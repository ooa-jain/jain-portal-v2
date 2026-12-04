"use server";

import { revalidatePath } from "next/cache";
import ExcelJS from "exceljs";
import { z } from "zod";
import type { Document } from "mongodb";
import { getCurrentUser } from "@/lib/auth";
import { collections } from "@/lib/db";
import {
  campusFromCity,
  deptKey,
  forgetDepartmentNames,
  getDepartment,
  logActivity,
  portalDeptName,
  saveDepartment,
  validUsername,
} from "@/lib/departments";
import type { ActionResult } from "@/lib/types";
import { str } from "@/lib/utils";
import { getSettings } from "@/lib/data";
import { env } from "@/lib/env";
import { DEMO_DEPARTMENT } from "@/lib/constants";

async function admin() {
  const user = await getCurrentUser();
  return user?.isAdmin && !user.impersonatedBy ? user : null;
}
const DENIED = { ok: false as const, error: "Admin access is required." };

function refresh() {
  forgetDepartmentNames();
  revalidatePath("/admin", "layout");
}

/** An issued password: 6–100 characters, no spaces. */
function okPassword(value: string) {
  return /^\S{6,100}$/.test(value);
}

// ── Import the credential sheet ─────────────────────────────────────

export type ImportResult = {
  created: number;
  updated: number;
  passwordsSet: number;
  skipped: { row: number; reason: string }[];
  /** Logins removed by "remove every other login" (admins are always kept). */
  removed: number;
};

const HEADERS: Record<string, string[]> = {
  name: ["department", "department name", "dept"],
  school: ["school", "faculty"],
  city: ["city", "campus", "location"],
  hodName: ["hod name", "hod", "head of department"],
  hodEmail: ["hod email", "email", "hod mail"],
  username: ["username", "user name", "login", "user id"],
  password: ["password", "pass"],
};

/**
 * Import departments from the Office's credential sheet (columns: Department,
 * School, City, HoD Name, HoD Email, Username, Password). Each row becomes a
 * department and its login. A department that has already signed in keeps its
 * password unless `replacePasswords` is set.
 */
export async function importDepartments(form: FormData): Promise<ActionResult<ImportResult>> {
  const me = await admin();
  if (!me) return DENIED;
  const file = form.get("file");
  const replacePasswords = form.get("replacePasswords") === "on";
  const removeOthers = form.get("removeOthers") === "on";
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose the Excel file to import." };
  if (file.size > 5 * 1024 * 1024) return { ok: false, error: "That file is too large (5 MB at most)." };
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, error: "Upload an .xlsx Excel file." };

  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
  } catch {
    return { ok: false, error: "That file could not be read as an Excel workbook." };
  }
  const sheet = book.worksheets[0];
  if (!sheet) return { ok: false, error: "The workbook has no sheets." };

  const cellText = (value: ExcelJS.CellValue): string => {
    if (value === null || value === undefined) return "";
    if (typeof value === "object") {
      if ("text" in value) return str(value.text).trim();
      if ("result" in value) return str(value.result).trim();
      if ("richText" in value) return value.richText.map((t) => t.text).join("").trim();
      if ("hyperlink" in value) return str((value as { text?: string }).text ?? value.hyperlink).trim();
    }
    return String(value).trim();
  };

  // Find the header row (the first row naming a Username column).
  let headerRow = 0;
  const columns: Record<string, number> = {};
  for (let r = 1; r <= Math.min(sheet.rowCount, 10) && !headerRow; r++) {
    const row = sheet.getRow(r);
    const found: Record<string, number> = {};
    row.eachCell((cell, col) => {
      const text = cellText(cell.value).toLowerCase();
      for (const [field, names] of Object.entries(HEADERS)) if (!found[field] && names.includes(text)) found[field] = col;
    });
    if (found.username && found.name) {
      headerRow = r;
      Object.assign(columns, found);
    }
  }
  if (!headerRow) return { ok: false, error: "No header row found. The sheet needs at least Department and Username columns." };

  const result: ImportResult = { created: 0, updated: 0, passwordsSet: 0, skipped: [], removed: 0 };
  const seenUsernames = new Set<string>();
  const nameOwner = new Map<string, string>();
  for (const doc of await collections.departments().find({}, { projection: { name: 1 } }).toArray()) nameOwner.set(str(doc.name), str(doc._id));

  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const get = (field: string) => (columns[field] ? cellText(row.getCell(columns[field]).value) : "");
    const username = get("username");
    const sheetName = get("name");
    if (!username && !sheetName) continue;
    if (!validUsername(username)) {
      result.skipped.push({ row: r, reason: `Username "${username || "(blank)"}" is not valid (letters, digits, _ . - only).` });
      continue;
    }
    const key = deptKey(username);
    if (seenUsernames.has(key)) {
      result.skipped.push({ row: r, reason: `Username ${username} appears twice in the sheet.` });
      continue;
    }
    seenUsernames.add(key);
    if (!sheetName) {
      result.skipped.push({ row: r, reason: `No department name for ${username}.` });
      continue;
    }
    const campus = campusFromCity(get("city")) || "Bengaluru";
    const name = portalDeptName(sheetName, campus);
    const owner = nameOwner.get(name);
    if (owner && owner !== key) {
      result.skipped.push({ row: r, reason: `"${name}" already belongs to login ${owner}. Two logins cannot share one department.` });
      continue;
    }
    const existing = await collections.departments().findOne({ _id: key as unknown as Document["_id"] });
    // A column the sheet does not have keeps what the portal already holds.
    const keep = (field: string, stored: string) => (columns[field] ? get(field) : str(existing?.[stored]));
    const hodEmail = keep("hodEmail", "hod_email").toLowerCase();
    if (hodEmail && !z.string().email().safeParse(hodEmail).success) {
      result.skipped.push({ row: r, reason: `HoD email "${hodEmail}" for ${username} is not a valid address.` });
      continue;
    }
    const sheetPassword = get("password");
    const alreadySignedIn = Boolean(existing && str(existing.signed_in_at));
    let password: string | "generate" | null = null;
    if (!existing || !alreadySignedIn || replacePasswords) {
      password = sheetPassword && okPassword(sheetPassword) ? sheetPassword : existing ? null : "generate";
    }

    const saved = await saveDepartment(
      { username, name, school: keep("school", "school"), campus, hodName: keep("hodName", "hod_name").replace(/\s+/g, " "), hodEmail },
      password,
    );
    nameOwner.set(name, key);
    if (saved.created) result.created++;
    else result.updated++;
    if (saved.password) result.passwordsSet++;
  }

  // "Remove every other login": only the Office's admins and the logins in this sheet remain.
  if (removeOthers) {
    if (seenUsernames.size === 0 || result.skipped.length > 0) {
      return { ok: false, error: "Nothing was removed: fix the skipped rows first (the other logins were only removed if every row imports)." };
    }
    result.removed = await removeOtherLogins([...seenUsernames], me.email);
  }

  await logActivity(me.email, "departments.import", `${file.name}: ${result.created} new, ${result.updated} updated, ${result.skipped.length} skipped${removeOthers ? `, ${result.removed} other logins removed` : ""}`);
  refresh();
  return { ok: true, ...result };
}

/**
 * Delete every account except admins and the given department logins: old
 * email logins, faculty accounts and the demo accounts (with the demo
 * department's test records). Submissions and documents of real departments stay.
 */
async function removeOtherLogins(keepKeys: string[], adminEmail: string): Promise<number> {
  const settings = await getSettings();
  const admins = [...new Set([adminEmail, ...env.adminEmails, ...settings.admin_emails].map((e) => e.toLowerCase()))];
  const users = collections.users();
  const filter = {
    email: { $nin: [...keepKeys, ...admins] },
    is_admin: { $ne: true },
    role: { $ne: "admin" },
  };
  const removed = await users.deleteMany(filter);
  await Promise.all([
    collections.departments().deleteMany({ _id: { $nin: keepKeys as unknown as Document["_id"][] } }),
    collections.facultySignups().deleteMany({}),
    collections.accessRequests().deleteMany({}),
    collections.submissions().deleteMany({ "identity.dept": DEMO_DEPARTMENT }),
    collections.facultySubmissions().deleteMany({ dept: DEMO_DEPARTMENT }),
    collections.documents().deleteMany({ dept: DEMO_DEPARTMENT }),
  ]);
  return removed.deletedCount;
}

// ── Add / edit one department ───────────────────────────────────────

const deptSchema = z.object({
  originalKey: z.string().max(60).default(""),
  username: z.string().trim().max(48),
  name: z.string().trim().min(3).max(200),
  school: z.string().trim().max(200).default(""),
  campus: z.string().trim().min(2).max(80),
  hodName: z.string().trim().max(200).default(""),
  hodEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(200)]).default(""),
  /** none = keep the current password; generate = make a new one; set = use `password`. */
  passwordMode: z.enum(["none", "generate", "set"]).default("none"),
  password: z.string().max(100).default(""),
});

export async function saveDepartmentRecord(input: z.input<typeof deptSchema>): Promise<ActionResult<{ password?: string }>> {
  const me = await admin();
  if (!me) return DENIED;
  const parsed = deptSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the department name, campus and HoD email." };
  const data = parsed.data;
  if (!validUsername(data.username)) return { ok: false, error: "The username can use letters, digits, _ . and - (2–48 characters)." };
  const key = deptKey(data.username);
  if (data.originalKey && data.originalKey !== key) return { ok: false, error: "A username cannot be changed. Add a new department instead." };
  const existing = await getDepartment(key);
  if (!data.originalKey && existing) return { ok: false, error: `The username ${data.username} is already used by ${existing.name}.` };
  const clash = await collections.departments().findOne({ name: data.name, _id: { $ne: key as unknown as Document["_id"] } });
  if (clash) return { ok: false, error: `"${data.name}" already has the login ${str(clash.username)}.` };
  if (data.passwordMode === "set" && !okPassword(data.password)) return { ok: false, error: "The password needs 6–100 characters, without spaces." };

  const password = data.passwordMode === "set" ? data.password : data.passwordMode === "generate" || !existing ? "generate" : null;
  const saved = await saveDepartment(
    { username: data.username, name: data.name, school: data.school, campus: data.campus, hodName: data.hodName, hodEmail: data.hodEmail },
    password,
  );
  await logActivity(me.email, existing ? "department.edit" : "department.add", data.username);
  refresh();
  return { ok: true, ...(saved.password && data.passwordMode !== "set" ? { password: saved.password } : {}) };
}

/** Issue a new password for a department. It is shown again until the department signs in. */
export async function resetDepartmentPassword(key: string): Promise<ActionResult<{ password: string }>> {
  const me = await admin();
  if (!me) return DENIED;
  const dept = await getDepartment(key);
  if (!dept) return { ok: false, error: "Department not found." };
  const saved = await saveDepartment(
    { username: dept.username, name: dept.name, school: dept.school, campus: dept.campus, hodName: dept.hodName, hodEmail: dept.hodEmail },
    "generate",
  );
  await collections.users().updateOne({ email: dept.key }, { $set: { failed_logins: 0, lock_until: null } });
  await logActivity(me.email, "department.reset", dept.username);
  refresh();
  return { ok: true, password: saved.password };
}

/** Switch a department's login off (its records stay) or back on. */
export async function setDepartmentActive(key: string, active: boolean): Promise<ActionResult> {
  const me = await admin();
  if (!me) return DENIED;
  const dept = await getDepartment(key);
  if (!dept) return { ok: false, error: "Department not found." };
  await collections.departments().updateOne({ _id: dept.key as unknown as Document["_id"] }, { $set: { active } });
  // A switched-off login cannot sign in: its password is removed; switching back on issues a new one.
  if (active) {
    await saveDepartment(
      { username: dept.username, name: dept.name, school: dept.school, campus: dept.campus, hodName: dept.hodName, hodEmail: dept.hodEmail },
      "generate",
    );
  } else {
    await collections.users().updateOne({ email: dept.key }, { $unset: { password: "" } });
  }
  await logActivity(me.email, active ? "department.enable" : "department.disable", dept.username);
  refresh();
  return { ok: true };
}
