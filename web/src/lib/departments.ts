import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import type { Document, Filter } from "mongodb";
import { collections } from "./db";
import { env } from "./env";
import { DEMO_DEPARTMENT, DEPARTMENTS } from "./constants";
import { getSettings } from "./data";
import { generatePassword, hashPassword } from "./password";
import { nowStamp, str } from "./utils";

/**
 * The department master. Each department signs in with its own login: the
 * username is the department code (e.g. "BNG_sos_btg") and the account belongs
 * to the department, not to a person, so a HoD who runs two departments has two
 * logins. The account's key in `users.email` is the lower-cased username; the
 * HoD's real address is kept as `contact_email` for mail.
 *
 * The password the Office issued is kept encrypted until the department first
 * signs in, so the Office can read it out or print the credential sheet; after
 * that only a reset gives a new one.
 */

export const DEPT_CAMPUSES = ["Bengaluru", "Kochi"] as const;

export type Department = {
  key: string;
  username: string;
  name: string;
  school: string;
  campus: string;
  hodName: string;
  hodEmail: string;
  active: boolean;
  hasLogin: boolean;
  signedInAt: string;
  lastLogin: string;
  /** Only filled for admin views, and only until the department first signs in. */
  issuedPassword: string;
  createdAt: string;
};

export function deptKey(username: string): string {
  return str(username).trim().toLowerCase();
}

export function validUsername(username: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{1,47}$/.test(str(username).trim());
}

/** "Bangalore" / "Bengaluru" / "BNG" -> "Bengaluru"; "Kochi" / "Cochin" / "KOC" -> "Kochi". */
export function campusFromCity(city: string): string {
  const c = str(city).trim().toLowerCase();
  if (/^(bangalore|bengaluru|blr|bng)/.test(c)) return "Bengaluru";
  if (/^(kochi|cochin|koc)/.test(c)) return "Kochi";
  return str(city).trim();
}

/**
 * The name a department is filed under. Data is separated by this name, so a
 * Kochi department gets its own ("Department of Commerce – Kochi") and never
 * sees the Bengaluru department's records. Short names in the sheet map to the
 * names the portal already used, so earlier submissions stay with them.
 */
export function portalDeptName(sheetName: string, campus: string): string {
  let name = str(sheetName).trim().replace(/\s+/g, " ");
  const aliases: Record<string, string> = { cersse: "Department of CERSSE", sser: "Department of SSER" };
  name = aliases[name.toLowerCase()] ?? name;
  if (!/^(department|office|school|centre|center)\b/i.test(name)) name = `Department of ${name}`;
  if (campus === "Kochi" && !/kochi/i.test(name)) name = `${name} – Kochi`;
  return name;
}

// ── Issued password, encrypted at rest ───────────────────────────────

function cipherKey() {
  return createHash("sha256").update(`dept-issued-password:${env.sessionSecret}`).digest();
}

export function sealPassword(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

export function openPassword(sealed: string): string {
  try {
    const [iv, tag, body] = str(sealed).split(".").map((p) => Buffer.from(p, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

// ── Reading ──────────────────────────────────────────────────────────

export function normalizeDepartment(doc: Document, withPassword = false): Department {
  return {
    key: str(doc._id),
    username: str(doc.username) || str(doc._id),
    name: str(doc.name),
    school: str(doc.school),
    campus: str(doc.campus),
    hodName: str(doc.hod_name),
    hodEmail: str(doc.hod_email),
    active: doc.active !== false,
    hasLogin: doc.has_login === true,
    signedInAt: str(doc.signed_in_at),
    lastLogin: str(doc.last_login),
    issuedPassword: withPassword && doc.issued_password ? openPassword(str(doc.issued_password)) : "",
    createdAt: str(doc.created_at),
  };
}

export async function listDepartments(filter: Filter<Document> = {}, withPassword = false): Promise<Department[]> {
  const docs = await collections.departments().find(filter).sort({ campus: 1, name: 1 }).limit(2000).toArray();
  return docs.map((d) => normalizeDepartment(d, withPassword));
}

export async function getDepartment(key: string, withPassword = false): Promise<Department | null> {
  const doc = await collections.departments().findOne({ _id: deptKey(key) as unknown as Document["_id"] });
  return doc ? normalizeDepartment(doc, withPassword) : null;
}

export async function getDepartmentByName(name: string): Promise<Department | null> {
  if (!name) return null;
  const doc = await collections.departments().findOne({ name });
  return doc ? normalizeDepartment(doc) : null;
}

let namesMemo: { at: number; names: string[] } | null = null;

/**
 * Every department name the portal accepts: the department master plus the
 * built-in list (older submissions use those). Cached for a minute.
 */
export const getDepartmentNames = cache(async (): Promise<string[]> => {
  if (namesMemo && Date.now() - namesMemo.at < 60_000) return namesMemo.names;
  const fromMaster = (await collections.departments().distinct("name", { active: { $ne: false } })).map(String).filter(Boolean);
  const names = [...new Set([...DEPARTMENTS, ...fromMaster])].sort((a, b) => {
    // Offices first, then alphabetical.
    const office = (n: string) => (/^office/i.test(n) ? 0 : 1);
    return office(a) - office(b) || a.localeCompare(b);
  });
  namesMemo = { at: Date.now(), names };
  return names;
});

export function forgetDepartmentNames() {
  namesMemo = null;
}

// ── Writing ──────────────────────────────────────────────────────────

export type DepartmentInput = {
  username: string;
  name: string;
  school: string;
  campus: string;
  hodName: string;
  hodEmail: string;
};

/**
 * Create or update a department and its login. `password`: a string sets that
 * password, "generate" makes one, null leaves the login's password alone.
 * Returns the password that was set, if any.
 */
export async function saveDepartment(input: DepartmentInput, password: string | "generate" | null): Promise<{ password: string; created: boolean }> {
  const key = deptKey(input.username);
  const now = nowStamp();
  const plain = password === "generate" ? generatePassword() : password ?? "";
  const existing = await collections.departments().findOne({ _id: key as unknown as Document["_id"] });

  await collections.departments().updateOne(
    { _id: key as unknown as Document["_id"] },
    {
      $set: {
        username: input.username.trim(),
        name: input.name,
        school: input.school,
        campus: input.campus,
        hod_name: input.hodName,
        hod_email: input.hodEmail.toLowerCase(),
        active: true,
        has_login: true,
        updated_at: now,
        ...(plain ? { issued_password: sealPassword(plain), password_issued_at: now, signed_in_at: "" } : {}),
      },
      $setOnInsert: { created_at: now },
    },
    { upsert: true },
  );

  // Records filed under the old name move with a rename.
  if (existing && str(existing.name) && str(existing.name) !== input.name) {
    await renameDepartmentData(str(existing.name), input.name);
  }

  await collections.users().updateOne(
    { email: key },
    {
      $set: {
        username: input.username.trim(),
        name: input.hodName || input.name,
        department: input.name,
        contact_email: input.hodEmail.toLowerCase(),
        role: "hod",
        kind: "department",
        is_admin: false,
        first_time_login: false,
        ...(plain ? { password: await hashPassword(plain), password_changed_at: now, failed_logins: 0, lock_until: null } : {}),
      },
      $setOnInsert: { email: key, created_at: now, auth_provider: "department", picture: "" },
    },
    { upsert: true },
  );
  forgetDepartmentNames();
  return { password: plain, created: !existing };
}

/** Move a department's records to its new name (only used when the Office renames a department). */
async function renameDepartmentData(from: string, to: string) {
  await Promise.all([
    collections.submissions().updateMany({ "identity.dept": from }, { $set: { "identity.dept": to } }),
    collections.facultySubmissions().updateMany({ dept: from }, { $set: { dept: to } }),
    collections.documents().updateMany({ dept: from }, { $set: { dept: to } }),
    collections.users().updateMany({ department: from, kind: { $ne: "department" } }, { $set: { department: to } }),
  ]);
}

/** Called after a department signs in: the issued password is no longer shown. */
export async function markDepartmentSignedIn(key: string) {
  await collections.departments().updateOne(
    { _id: key as unknown as Document["_id"] },
    { $set: { signed_in_at: nowStamp(), last_login: nowStamp() }, $unset: { issued_password: "" } },
  );
}

/** The address mail for an account goes to: an email key as it is, a department login's HoD email. */
export async function mailboxFor(accountKey: string): Promise<string> {
  const key = str(accountKey).trim().toLowerCase();
  if (key.includes("@")) return key;
  if (!key) return "";
  const doc = await collections.users().findOne({ email: key }, { projection: { contact_email: 1 } });
  return str(doc?.contact_email).toLowerCase();
}

/**
 * Delete every account except admins and the given department logins: old
 * email logins, faculty accounts and the demo accounts (with the demo
 * department's test records). Submissions and documents of real departments stay.
 */
export async function removeOtherLogins(keepKeys: string[], alsoKeep: string[] = []): Promise<number> {
  const settings = await getSettings();
  const admins = [...new Set([...alsoKeep, ...env.adminEmails, ...settings.admin_emails].map((e) => e.toLowerCase()))];
  const removed = await collections.users().deleteMany({
    email: { $nin: [...keepKeys, ...admins] },
    is_admin: { $ne: true },
    role: { $ne: "admin" },
  });
  await Promise.all([
    collections.departments().deleteMany({ _id: { $nin: keepKeys as unknown as Document["_id"][] } }),
    collections.facultySignups().deleteMany({}),
    collections.accessRequests().deleteMany({}),
    collections.submissions().deleteMany({ "identity.dept": DEMO_DEPARTMENT }),
    collections.facultySubmissions().deleteMany({ dept: DEMO_DEPARTMENT }),
    collections.documents().deleteMany({ dept: DEMO_DEPARTMENT }),
  ]);
  forgetDepartmentNames();
  return removed.deletedCount;
}

// ── Activity log ─────────────────────────────────────────────────────

export type Activity = { id: string; at: string; who: string; action: string; target: string };

export async function logActivity(who: string, action: string, target = "") {
  try {
    await collections.activity().insertOne({ at: nowStamp(), at_date: new Date(), who: str(who).slice(0, 200), action, target: str(target).slice(0, 300) });
  } catch (error) {
    console.error("[activity] could not record:", (error as Error).message);
  }
}

export async function listActivity(limit = 10, skip = 0, filter: Filter<Document> = {}): Promise<Activity[]> {
  const docs = await collections.activity().find(filter).sort({ at_date: -1 }).skip(skip).limit(limit).toArray();
  return docs.map((d) => ({ id: String(d._id), at: str(d.at), who: str(d.who), action: str(d.action), target: str(d.target) }));
}
