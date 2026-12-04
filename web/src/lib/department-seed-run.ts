import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Document } from "mongodb";
import { collections } from "./db";
import { campusFromCity, deptKey, forgetDepartmentNames, logActivity, portalDeptName, removeOtherLogins, saveDepartment } from "./departments";
import { okPassword, parseLoginSheet } from "./department-sheet";
import { nowStamp } from "./utils";

/** Bump to run the one-time clean-up again on the next start. */
const CLEANUP_VERSION = "2026-12-dept-logins-v1";

/** Where the Office's login sheet is kept on the server. It is never in git. */
function sheetCandidates(): string[] {
  const fromEnv = process.env.DEPT_LOGIN_SHEET?.trim();
  if (fromEnv) return [path.resolve(fromEnv)];
  return [
    path.resolve(process.cwd(), "..", "ooa_portal_login.xlsx"),
    path.resolve(process.cwd(), "ooa_portal_login.xlsx"),
  ];
}

async function findSheet(): Promise<string | null> {
  for (const file of sheetCandidates()) {
    try {
      if ((await stat(/*turbopackIgnore: true*/ file)).isFile()) return file;
    } catch {
      // not there
    }
  }
  return null;
}

/**
 * At start-up: every department in the Office's login sheet (a file on the
 * server, see sheetCandidates) gets its login if it does not have one yet.
 * Existing logins are never changed here, so a reset or an edit made by the
 * Office stays. Once (per CLEANUP_VERSION), and only if every row of the sheet
 * is usable, every other non-admin login and the demo data are removed.
 */
export async function ensureDepartmentLogins(): Promise<void> {
  const file = await findSheet();
  if (!file) {
    console.log(`[departments] no login sheet found (looked for ${sheetCandidates().join(", ")}); nothing to add`);
    return;
  }
  const parsed = await parseLoginSheet(await readFile(/*turbopackIgnore: true*/ file));
  if (!parsed.ok) {
    console.error(`[departments] ${path.basename(file)}: ${parsed.error}`);
    return;
  }
  for (const s of parsed.skipped) console.error(`[departments] ${path.basename(file)} row ${s.row} skipped: ${s.reason}`);

  let created = 0;
  const conflicts: string[] = [];
  for (const row of parsed.rows) {
    const key = deptKey(row.username);
    if (await collections.departments().findOne({ _id: key as unknown as Document["_id"] }, { projection: { _id: 1 } })) continue;
    const campus = campusFromCity(row.city) || "Bengaluru";
    const name = portalDeptName(row.name, campus);
    const owner = await collections.departments().findOne({ name }, { projection: { _id: 1 } });
    if (owner) {
      conflicts.push(`${row.username}: "${name}" already belongs to ${String(owner._id)}`);
      continue;
    }
    await saveDepartment(
      { username: row.username, name, school: row.school, campus, hodName: row.hodName, hodEmail: row.hodEmail },
      row.password && okPassword(row.password) ? row.password : "generate",
    );
    await collections.departments().updateOne({ _id: key as unknown as Document["_id"] }, { $set: { from_sheet: true } });
    created++;
  }
  for (const c of conflicts) console.error(`[departments] not added: ${c}`);
  if (created) {
    forgetDepartmentNames();
    await logActivity("system", "departments.seed", `${created} department logins created from ${path.basename(file)}`);
    console.log(`[departments] created ${created} department logins from ${path.basename(file)}`);
  }

  // One-time clean-up: only admins and the sheet's department logins remain.
  const marker = await collections.settings().findOne({ _id: "dept_cleanup" as unknown as Document["_id"] });
  if (marker?.version === CLEANUP_VERSION) return;
  if (parsed.rows.length === 0 || parsed.skipped.length > 0 || conflicts.length > 0) {
    console.error("[departments] one-time clean-up not run: fix the sheet rows reported above first");
    return;
  }
  const removed = await removeOtherLogins(parsed.rows.map((r) => deptKey(r.username)));
  await collections.settings().updateOne(
    { _id: "dept_cleanup" as unknown as Document["_id"] },
    { $set: { version: CLEANUP_VERSION, at: nowStamp(), removed } },
    { upsert: true },
  );
  await logActivity("system", "logins.cleanup", `${removed} other logins and the demo data removed`);
  console.log(`[departments] one-time clean-up removed ${removed} other logins`);
}
