import "server-only";
import type { Document } from "mongodb";
import { collections } from "./db";
import { str } from "./utils";

/**
 * A department's faculty, as its HoD sees them: everyone who registered from
 * one of its links or set it as their department, plus anyone who answered one
 * of its checklists (faculty from other departments teaching its programmes).
 */

export type StageState = "not_started" | "opened" | "submitted" | "approved" | "needs_changes";

export type FacultyStage = {
  state: StageState;
  courses: number;
  pending: number;
  lastAt: string;
};

export type FacultyMember = {
  email: string;
  name: string;
  homeDept: string;
  registered: boolean;
  registeredAt: string;
  lastLogin: string;
  /** Has answered any of this department's checklists, in any semester. */
  filledBefore: boolean;
  readiness: FacultyStage;
  closure: FacultyStage;
};

type LinkRef = { id: string; form_type: "readiness" | "closure" };

function stage(responses: Document[], opened: boolean): FacultyStage {
  if (responses.length === 0) return { state: opened ? "opened" : "not_started", courses: 0, pending: 0, lastAt: "" };
  const statuses = responses.map((r) => str(r.hod_review_status));
  const pending = statuses.filter((s) => s === "pending").length;
  const state: StageState = statuses.includes("needs_changes") ? "needs_changes" : pending ? "submitted" : "approved";
  const lastAt = responses.map((r) => str(r.timestamp)).sort().pop() ?? "";
  return { state, courses: responses.length, pending, lastAt };
}

export async function getFacultyRoster(dept: string, semester: string): Promise<FacultyMember[]> {
  if (!dept) return [];
  const links: LinkRef[] = (
    await collections
      .submissions()
      .find({ "identity.dept": dept, "identity.semester": semester, share_token: { $exists: true, $ne: "" } }, { projection: { form_type: 1 } })
      .toArray()
  ).map((d) => ({ id: String(d._id), form_type: d.form_type === "closure" ? "closure" : "readiness" }));

  const [answeredEmails, allResponses] = await Promise.all([
    collections.facultySubmissions().distinct("faculty_email", { dept }),
    collections
      .facultySubmissions()
      .find({ dept, semester }, { projection: { faculty_email: 1, faculty_name: 1, form_type: 1, hod_review_status: 1, timestamp: 1 } })
      .toArray(),
  ]);
  const emails = [...new Set(answeredEmails.map((e) => str(e).toLowerCase()).filter(Boolean))];
  const users = await collections
    .users()
    .find(
      { $or: [{ role: "faculty", department: dept }, { email: { $in: emails } }] },
      { projection: { email: 1, name: 1, department: 1, created_at: 1, last_login: 1, opened: 1, role: 1, kind: 1, is_admin: 1 } },
    )
    .limit(5000)
    .toArray();

  const byEmail = new Map<string, Document>();
  for (const u of users) if (u.kind !== "department" && u.is_admin !== true && u.role !== "admin") byEmail.set(str(u.email).toLowerCase(), u);
  const names = new Map<string, string>();
  for (const r of allResponses) names.set(str(r.faculty_email).toLowerCase(), str(r.faculty_name));
  const answered = new Set(emails);

  const everyone = [...new Set([...byEmail.keys(), ...emails])];
  return everyone
    .map((email) => {
      const u = byEmail.get(email);
      const mine = allResponses.filter((r) => str(r.faculty_email).toLowerCase() === email);
      const opened = (type: LinkRef["form_type"]) => links.some((l) => l.form_type === type && u?.opened?.[l.id]);
      return {
        email,
        name: str(u?.name) || names.get(email) || email.split("@")[0],
        homeDept: str(u?.department),
        registered: Boolean(u),
        registeredAt: str(u?.created_at),
        lastLogin: str(u?.last_login),
        filledBefore: answered.has(email),
        readiness: stage(mine.filter((r) => r.form_type !== "closure"), opened("readiness")),
        closure: stage(mine.filter((r) => r.form_type === "closure"), opened("closure")),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Remember that a faculty member opened a checklist link (shown to the HoD as "Opened"). */
export async function markChecklistOpened(email: string, parentId: string) {
  if (!/^[a-f0-9]{24}$/.test(parentId)) return;
  await collections.users().updateOne({ email, role: "faculty", [`opened.${parentId}`]: { $exists: false } }, { $set: { [`opened.${parentId}`]: new Date().toISOString() } });
}
