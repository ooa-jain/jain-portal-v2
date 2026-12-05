import "server-only";
import { cache } from "react";
import { ObjectId, type Document, type Filter } from "mongodb";
import { collections } from "./db";
import {
  CAMPUS_DEFAULTS_VERSION,
  DEFAULT_CAMPUSES,
  DEFAULT_SEMESTERS,
  DEFAULT_YEARS,
  HOD_CLOSURE_SECTIONS,
  isFormModuleKey,
  moduleFromLabel,
  type FormModuleKey,
} from "./constants";
import type {
  AccessRequest,
  Checklist,
  EditRequest,
  PortalNotification,
  FacultySubmission,
  GlobalSettings,
  Identity,
  PortalUser,
  Report,
  Submission,
} from "./types";
import { str } from "./utils";
import type { CurrentUser } from "./auth";

// ── Settings ────────────────────────────────────────────────────────

export const getSettings = cache(async (): Promise<GlobalSettings> => {
  const doc: Document = (await collections.settings().findOne({ _id: "global" })) ?? {};
  const list = (value: unknown, fallback: string[]) =>
    Array.isArray(value) ? value.map(str).filter(Boolean) : fallback;
  return {
    readiness_enabled: doc.readiness_enabled !== false,
    closure_enabled: doc.closure_enabled !== false,
    iea_enabled: doc.iea_enabled !== false,
    readiness_deadline: str(doc.readiness_deadline),
    closure_deadline: str(doc.closure_deadline),
    iea_deadline: str(doc.iea_deadline),
    enabled_years: list(doc.enabled_years, DEFAULT_YEARS),
    enabled_semesters: list(doc.enabled_semesters, DEFAULT_SEMESTERS),
    // A list saved before new default campuses were added gets them too (until Settings is saved again).
    campuses:
      Array.isArray(doc.campuses) && doc.campus_defaults_v !== CAMPUS_DEFAULTS_VERSION
        ? [...new Set([...list(doc.campuses, []), ...DEFAULT_CAMPUSES])]
        : list(doc.campuses, DEFAULT_CAMPUSES),
    admin_emails: list(doc.admin_emails, []).map((e) => e.toLowerCase()),
  };
});

// ── Normalisers: tolerate every legacy shape found in old documents ──

export function toObjectId(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

function normalizeIdentity(raw: unknown): Identity {
  const i = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    submitterEmail: str(i.submitterEmail),
    submitterName: str(i.submitterName),
    campus: str(i.campus),
    dept: str(i.dept),
    hodName: str(i.hodName) || str(i.hod),
    hodEmail: str(i.hodEmail) || str(i.email),
    semester: str(i.semester) || str(i.sem),
    acYear: str(i.acYear) || str(i.ac_year),
    subDate: str(i.subDate) || str(i.date),
    hodDeadline: str(i.hodDeadline),
    programme: str(i.programme),
  };
}

export function normalizeChecklist(raw: unknown): Checklist {
  const out: Checklist = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    out[id] = { status: str(v.status), remark: str(v.remark) };
  }
  return out;
}

function normalizeReport(raw: unknown): Report {
  const out: Report = {};
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const section of HOD_CLOSURE_SECTIONS) {
    const value = source[section.id];
    if (value && typeof value === "object") {
      const v = value as Record<string, unknown>;
      out[section.id] = {
        title: section.title,
        text: str(v.text),
        link: str(v.link),
        file_url: str(v.file_url),
      };
    } else {
      // Very old documents stored the narrative as a bare string.
      out[section.id] = { title: section.title, text: str(value), link: "", file_url: "" };
    }
  }
  return out;
}

function normalizeEditRequest(raw: unknown): EditRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = r.status === "approved" ? "approved" : r.status === "pending" || r.pending === true ? "pending" : null;
  return status ? { status, comment: str(r.comment), timestamp: str(r.timestamp) } : null;
}

export function normalizeSubmission(doc: Document): Submission {
  return {
    _id: String(doc._id),
    form_type: isFormModuleKey(doc.form_type) ? doc.form_type : "readiness",
    identity: normalizeIdentity(doc.identity),
    hodChecklist: normalizeChecklist(doc.hodChecklist),
    hodReport: normalizeReport(doc.hodReport),
    _draft: doc._draft === true,
    timestamp: str(doc.timestamp),
    share_token: str(doc.share_token),
    edit_count: typeof doc.edit_count === "number" ? doc.edit_count : 0,
    edit_request: normalizeEditRequest(doc.edit_request),
    link_sent: Array.isArray(doc.link_sent)
      ? doc.link_sent.map((x: Document) => ({ email: str(x?.email).toLowerCase(), at: str(x?.at) })).filter((x: { email: string }) => x.email)
      : [],
  };
}

export function normalizeFaculty(doc: Document): FacultySubmission {
  return {
    _id: String(doc._id),
    parent_submission_id: str(doc.parent_submission_id),
    form_type: isFormModuleKey(doc.form_type) ? doc.form_type : "readiness",
    dept: str(doc.dept),
    campus: str(doc.campus),
    semester: str(doc.semester),
    ac_year: str(doc.ac_year),
    hod_name: str(doc.hod_name),
    hod_email: str(doc.hod_email),
    faculty_name: str(doc.faculty_name),
    faculty_email: str(doc.faculty_email),
    course_name: str(doc.course_name),
    course_code: str(doc.course_code),
    program: str(doc.program),
    year_sem: str(doc.year_sem),
    no_of_students: str(doc.no_of_students),
    checklist: normalizeChecklist(doc.checklist),
    attachments: Array.isArray(doc.attachments)
      ? doc.attachments.map((a: Record<string, unknown>) => ({ name: str(a?.name), url: str(a?.url) })).filter((a: { url: string }) => a.url)
      : [],
    course_remarks: str(doc.course_remarks),
    faculty_dept: str(doc.faculty_dept),
    hod_remarks: str(doc.hod_remarks),
    hod_review_status: str(doc.hod_review_status) || "pending",
    timestamp: str(doc.timestamp),
    reviewed_at: str(doc.reviewed_at) || undefined,
    reviewed_by: str(doc.reviewed_by) || undefined,
  };
}

export function normalizeUser(doc: Document, adminEmails: Set<string>): PortalUser {
  const email = str(doc.email).toLowerCase();
  return {
    _id: String(doc._id),
    email,
    name: str(doc.name),
    department: str(doc.department),
    picture: str(doc.picture),
    is_admin: adminEmails.has(email) || doc.is_admin === true || doc.role === "admin",
    can_readiness: doc.can_readiness !== false,
    can_closure: doc.can_closure !== false,
    can_iea: doc.can_iea !== false,
    readiness_access_override: doc.readiness_access_override === true,
    closure_access_override: doc.closure_access_override === true,
    iea_access_override: doc.iea_access_override === true,
    has_password: Boolean(doc.password),
    is_faculty: doc.role === "faculty" && !(adminEmails.has(email) || doc.is_admin === true),
    locked: Boolean(doc.lock_until) && new Date(str(doc.lock_until)).getTime() > Date.now(),
    created_at: str(doc.created_at),
    last_login: str(doc.last_login),
  };
}

// ── Access rules ────────────────────────────────────────────────────

/** A user may open a submission they made, one from their own department, or any if admin. */
export function canViewSubmission(user: CurrentUser, sub: Submission): boolean {
  if (user.isAdmin) return true;
  if (sub.identity.submitterEmail.toLowerCase() === user.email) return true;
  // Faculty accounts see only their own responses, never the department's HOD submissions.
  if (user.isFaculty) return false;
  return Boolean(user.department) && sub.identity.dept === user.department;
}

/** Only the submitter (or an admin) may change or delete a submission. */
export function canEditSubmission(user: CurrentUser, sub: Submission): boolean {
  return user.isAdmin || sub.identity.submitterEmail.toLowerCase() === user.email;
}

// ── Queries ─────────────────────────────────────────────────────────

export async function getSubmission(id: string): Promise<Submission | null> {
  const _id = toObjectId(id);
  if (!_id) return null;
  const doc = await collections.submissions().findOne({ _id });
  return doc ? normalizeSubmission(doc) : null;
}

export async function getSubmissionByToken(token: string): Promise<Submission | null> {
  if (!token) return null;
  const doc = await collections.submissions().findOne({ share_token: token });
  return doc ? normalizeSubmission(doc) : null;
}

async function facultyCounts(parentIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (parentIds.length === 0) return counts;
  const rows = await collections
    .facultySubmissions()
    .aggregate([
      { $match: { parent_submission_id: { $in: parentIds } } },
      { $group: { _id: "$parent_submission_id", count: { $sum: 1 } } },
    ])
    .toArray();
  for (const row of rows) counts.set(String(row._id), Number(row.count));
  return counts;
}

/** One page of submissions (newest first) and how many match in all, for large admin lists. */
export async function listSubmissionsPage(filter: Filter<Document>, page: number, pageSize: number): Promise<{ items: Submission[]; total: number }> {
  const [docs, total] = await Promise.all([
    collections.submissions().find(filter).sort({ timestamp: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    collections.submissions().countDocuments(filter),
  ]);
  const items = docs.map(normalizeSubmission);
  const counts = await facultyCounts(items.map((s) => s._id));
  for (const item of items) item.faculty_submission_count = counts.get(item._id) ?? 0;
  return { items, total };
}

async function listSubmissions(filter: Filter<Document>): Promise<Submission[]> {
  const docs = await collections.submissions().find(filter).sort({ timestamp: -1 }).toArray();
  const subs = docs.map(normalizeSubmission);
  const counts = await facultyCounts(subs.map((s) => s._id));
  for (const sub of subs) sub.faculty_submission_count = counts.get(sub._id) ?? 0;
  return subs;
}

/** Submissions the user made, plus those from their department. */
export function listMySubmissions(user: CurrentUser, module?: FormModuleKey) {
  const scope: Filter<Document> = user.department
    ? { $or: [{ "identity.submitterEmail": user.email }, { "identity.dept": user.department }] }
    : { "identity.submitterEmail": user.email };
  return listSubmissions(module ? { ...scope, form_type: module } : scope);
}

/** Readiness and closure submissions matching a filter (e.g. one semester), newest first. */
export function listFormSubmissions(where: Filter<Document> = {}) {
  return listSubmissions({ form_type: { $in: ["readiness", "closure"] }, ...where });
}

export function listAllSubmissions() {
  return listSubmissions({ form_type: { $in: ["readiness", "closure"] } });
}

export async function listFacultySubmissions(parentId: string): Promise<FacultySubmission[]> {
  const docs = await collections
    .facultySubmissions()
    .find({ parent_submission_id: parentId })
    .sort({ timestamp: -1 })
    .toArray();
  return docs.map(normalizeFaculty);
}

export async function listFacultyForParents(
  parentIds: string[],
): Promise<Map<string, FacultySubmission[]>> {
  const map = new Map<string, FacultySubmission[]>();
  if (parentIds.length === 0) return map;
  const docs = await collections
    .facultySubmissions()
    .find({ parent_submission_id: { $in: parentIds } })
    .toArray();
  for (const doc of docs) {
    const fac = normalizeFaculty(doc);
    const list = map.get(fac.parent_submission_id) ?? [];
    list.push(fac);
    map.set(fac.parent_submission_id, list);
  }
  return map;
}

// ── Late-access requests and notifications ──────────────────────────

export function normalizeAccessRequest(doc: Document): AccessRequest {
  return {
    _id: String(doc._id),
    user_email: str(doc.user_email).toLowerCase(),
    user_name: str(doc.user_name),
    module: str(doc.module),
    module_key: moduleFromLabel(str(doc.module))?.key ?? "",
    comment: str(doc.comment),
    status: str(doc.status) || "pending",
    admin_comment: str(doc.admin_comment),
    timestamp: str(doc.timestamp),
  };
}

export async function listAccessRequests(email?: string): Promise<AccessRequest[]> {
  const docs = await collections
    .accessRequests()
    .find(email ? { user_email: email } : {})
    .sort({ timestamp: -1 })
    .toArray();
  return docs.map(normalizeAccessRequest);
}

export async function listNotifications(limit = 10): Promise<PortalNotification[]> {
  const docs = await collections.notifications().find().sort({ created_at: -1 }).limit(limit).toArray();
  return docs.map((doc) => ({
    _id: String(doc._id),
    title: str(doc.title),
    body: str(doc.body),
    created_at: str(doc.created_at),
    type: str(doc.type) || "custom",
  }));
}

export async function addNotification(title: string, body: string, type: "broadcast" | "custom") {
  await collections.notifications().insertOne({ title, body, type, created_at: new Date().toISOString().replace("Z", "") });
}

/** Faculty responses across every submission the user made (for the analysis page). */
export async function listFacultyForOwner(email: string) {
  const parents = (await collections.submissions().find({ "identity.submitterEmail": email }).toArray()).map(normalizeSubmission);
  const byParent = await listFacultyForParents(parents.map((p) => p._id));
  return parents.flatMap((parent) => (byParent.get(parent._id) ?? []).map((faculty) => ({ faculty, parent })));
}
