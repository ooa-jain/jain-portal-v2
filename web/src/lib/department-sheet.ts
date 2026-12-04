import "server-only";
import ExcelJS from "exceljs";
import { z } from "zod";
import { deptKey, validUsername } from "./departments";
import { str } from "./utils";

/**
 * Reads the Office's department login sheet (columns: Department, School, City,
 * HoD Name, HoD Email, Username, Password; only Department and Username are
 * required). Used by the admin import and by the start-up seed.
 */

export type SheetField = "name" | "school" | "city" | "hodName" | "hodEmail" | "username" | "password";

export type SheetRow = {
  row: number;
  username: string;
  name: string;
  school: string;
  city: string;
  hodName: string;
  hodEmail: string;
  password: string;
};

export type ParsedSheet =
  | { ok: true; rows: SheetRow[]; skipped: { row: number; reason: string }[]; columns: Set<SheetField> }
  | { ok: false; error: string };

const HEADERS: Record<SheetField, string[]> = {
  name: ["department", "department name", "dept"],
  school: ["school", "faculty"],
  city: ["city", "campus", "location"],
  hodName: ["hod name", "hod", "head of department"],
  hodEmail: ["hod email", "email", "hod mail"],
  username: ["username", "user name", "login", "user id"],
  password: ["password", "pass"],
};

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("text" in value) return str(value.text).trim();
    if ("result" in value) return str(value.result).trim();
    if ("richText" in value) return value.richText.map((t) => t.text).join("").trim();
    if ("hyperlink" in value) return str((value as { text?: string }).text ?? value.hyperlink).trim();
  }
  return String(value).trim();
}

export async function parseLoginSheet(data: Buffer): Promise<ParsedSheet> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    return { ok: false, error: "That file could not be read as an Excel workbook." };
  }
  const sheet = book.worksheets[0];
  if (!sheet) return { ok: false, error: "The workbook has no sheets." };

  // The header row is the first row naming both a Department and a Username column.
  let headerRow = 0;
  const columns: Partial<Record<SheetField, number>> = {};
  for (let r = 1; r <= Math.min(sheet.rowCount, 10) && !headerRow; r++) {
    const found: Partial<Record<SheetField, number>> = {};
    sheet.getRow(r).eachCell((cell, col) => {
      const text = cellText(cell.value).toLowerCase();
      for (const [field, names] of Object.entries(HEADERS) as [SheetField, string[]][]) {
        if (!found[field] && names.includes(text)) found[field] = col;
      }
    });
    if (found.username && found.name) {
      headerRow = r;
      Object.assign(columns, found);
    }
  }
  if (!headerRow) return { ok: false, error: "No header row found. The sheet needs at least Department and Username columns." };

  const rows: SheetRow[] = [];
  const skipped: { row: number; reason: string }[] = [];
  const seen = new Set<string>();
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const get = (field: SheetField) => (columns[field] ? cellText(row.getCell(columns[field]!).value) : "");
    const username = get("username");
    const name = get("name");
    if (!username && !name) continue;
    if (!validUsername(username)) {
      skipped.push({ row: r, reason: `Username "${username || "(blank)"}" is not valid (letters, digits, _ . - only).` });
      continue;
    }
    const key = deptKey(username);
    if (seen.has(key)) {
      skipped.push({ row: r, reason: `Username ${username} appears twice in the sheet.` });
      continue;
    }
    seen.add(key);
    if (!name) {
      skipped.push({ row: r, reason: `No department name for ${username}.` });
      continue;
    }
    const hodEmail = get("hodEmail").toLowerCase();
    if (hodEmail && !z.string().email().safeParse(hodEmail).success) {
      skipped.push({ row: r, reason: `HoD email "${hodEmail}" for ${username} is not a valid address.` });
      continue;
    }
    rows.push({
      row: r,
      username,
      name,
      school: get("school"),
      city: get("city"),
      hodName: get("hodName").replace(/\s+/g, " "),
      hodEmail,
      password: get("password"),
    });
  }
  return { ok: true, rows, skipped, columns: new Set(Object.keys(columns) as SheetField[]) };
}

/** An issued password: 6–100 characters, no spaces. */
export function okPassword(value: string) {
  return /^\S{6,100}$/.test(value);
}
