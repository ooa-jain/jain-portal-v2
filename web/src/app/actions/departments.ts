"use server";

import { revalidatePath } from "next/cache";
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
  removeOtherLogins,
  saveDepartment,
  validUsername,
} from "@/lib/departments";
import { okPassword, parseLoginSheet, type SheetField } from "@/lib/department-sheet";
import type { ActionResult } from "@/lib/types";
import { str } from "@/lib/utils";

async function admin() {
  const user = await getCurrentUser();
  return user?.isAdmin && !user.impersonatedBy ? user : null;
}
const DENIED = { ok: false as const, error: "Admin access is required." };

function refresh() {
  forgetDepartmentNames();
  revalidatePath("/admin", "layout");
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

  const parsed = await parseLoginSheet(Buffer.from(await file.arrayBuffer()));
  if (!parsed.ok) return parsed;

  const result: ImportResult = { created: 0, updated: 0, passwordsSet: 0, skipped: [...parsed.skipped], removed: 0 };
  const seenUsernames = new Set<string>(parsed.rows.map((r) => deptKey(r.username)));
  const nameOwner = new Map<string, string>();
  for (const doc of await collections.departments().find({}, { projection: { name: 1 } }).toArray()) nameOwner.set(str(doc.name), str(doc._id));

  for (const row of parsed.rows) {
    const key = deptKey(row.username);
    const campus = campusFromCity(row.city) || "Bengaluru";
    const name = portalDeptName(row.name, campus);
    const owner = nameOwner.get(name);
    if (owner && owner !== key) {
      result.skipped.push({ row: row.row, reason: `"${name}" already belongs to login ${owner}. Two logins cannot share one department.` });
      continue;
    }
    const existing = await collections.departments().findOne({ _id: key as unknown as Document["_id"] });
    // A column the sheet does not have keeps what the portal already holds.
    const keep = (field: SheetField, value: string, stored: string) => (parsed.columns.has(field) ? value : str(existing?.[stored]));
    const alreadySignedIn = Boolean(existing && str(existing.signed_in_at));
    let password: string | "generate" | null = null;
    if (!existing || !alreadySignedIn || replacePasswords) {
      password = row.password && okPassword(row.password) ? row.password : existing ? null : "generate";
    }

    const saved = await saveDepartment(
      {
        username: row.username,
        name,
        school: keep("school", row.school, "school"),
        campus,
        hodName: keep("hodName", row.hodName, "hod_name"),
        hodEmail: keep("hodEmail", row.hodEmail, "hod_email"),
      },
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
    result.removed = await removeOtherLogins([...seenUsernames], [me.email]);
  }

  await logActivity(me.email, "departments.import", `${file.name}: ${result.created} new, ${result.updated} updated, ${result.skipped.length} skipped${removeOthers ? `, ${result.removed} other logins removed` : ""}`);
  refresh();
  return { ok: true, ...result };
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
