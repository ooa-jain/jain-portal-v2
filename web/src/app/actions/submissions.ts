"use server";
import { getDepartmentNames } from "@/lib/departments";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { collections } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canEditSubmission, getSettings, getSubmission, toObjectId } from "@/lib/data";
import { isCustomCampus, LEGACY_CAMPUSES, DEMO_DEPARTMENT, FREE_EDIT_LIMIT, HOD_CLOSURE_SECTIONS, HOD_SECTIONS } from "@/lib/constants";
import { writeBlockedReason } from "@/lib/access";
import type { ActionResult } from "@/lib/types";
import { nowStamp } from "@/lib/utils";
import { acYearOf } from "@/lib/semester";

const text = (max: number) => z.string().trim().max(max).default("");

const identitySchema = z.object({
  campus: text(80),
  dept: text(200),
  hodName: text(200),
  hodEmail: text(200),
  semester: text(40),
  acYear: text(20),
  subDate: text(20),
  hodDeadline: text(20),
  programme: text(200),
});

const payloadSchema = z.object({
  id: z.string().optional(),
  form_type: z.enum(["readiness", "closure"]),
  draft: z.boolean(),
  identity: identitySchema,
  hodChecklist: z.record(z.string(), z.object({ status: text(40), remark: text(2000) })).default({}),
  hodReport: z
    .record(z.string(), z.object({ text: text(20000), link: text(2000), file_url: text(500) }))
    .default({}),
});

export type SubmissionPayload = z.input<typeof payloadSchema>;

export async function saveSubmission(
  input: SubmissionPayload,
): Promise<ActionResult<{ id: string; shareToken: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };

  const parsed = payloadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Some fields are invalid. Please review the form." };
  const data = parsed.data;
  // The Office of Academic Affairs reviews readiness and closure; it does not file a new one.
  if (user.isAdmin && !user.impersonatedBy && !data.id) {
    return { ok: false, error: "Admins review submissions in Administration → Submissions; departments file them." };
  }
  // Non-admins with a department always file for that department, whatever the form says.
  if (!user.isAdmin && user.department) data.identity.dept = user.department;
  // The academic year is always the semester's own ("Odd 2026-27" -> "2026-27").
  data.identity.acYear = acYearOf(data.identity.semester) || data.identity.acYear;
  const settings = await getSettings();

  const blocked = await writeBlockedReason(user, data.form_type);
  if (blocked) return { ok: false, error: blocked };

  // A final submission needs the identifying details; a draft can be partial.
  if (!data.draft) {
    const i = data.identity;
    if (![...settings.campuses, ...LEGACY_CAMPUSES].includes(i.campus) && !isCustomCampus(i.campus, settings.campuses)) return { ok: false, error: "Select a campus." };
    if (!(await getDepartmentNames()).includes(i.dept) && !(user.isDemo && i.dept === DEMO_DEPARTMENT)) return { ok: false, error: "Select a department." };
    if (!i.hodName || !i.hodEmail) return { ok: false, error: "Enter the HOD name and email." };
    if (!i.semester) return { ok: false, error: "Select the semester." };
  }

  // Keep only known item ids so stray keys can never be written.
  const hodChecklist: Record<string, { status: string; remark: string }> = {};
  const hodReport: Record<string, { title: string; text: string; link: string; file_url: string }> = {};
  if (data.form_type === "readiness") {
    for (const item of HOD_SECTIONS.flatMap((s) => s.items)) {
      hodChecklist[item.id] = data.hodChecklist[item.id] ?? { status: "", remark: "" };
    }
  } else {
    for (const section of HOD_CLOSURE_SECTIONS) {
      const answer = data.hodReport[section.id] ?? { text: "", link: "", file_url: "" };
      hodReport[section.id] = { title: section.title, ...answer };
    }
  }

  const submissions = collections.submissions();
  const timestamp = nowStamp();

  if (data.id) {
    const existing = await getSubmission(data.id);
    if (!existing) return { ok: false, error: "This submission no longer exists." };
    if (!canEditSubmission(user, existing)) {
      return { ok: false, error: "Only the person who created this submission can change it." };
    }
    if (existing.form_type !== data.form_type) return { ok: false, error: "Form type mismatch." };

    const shareToken = existing.share_token || randomBytes(16).toString("base64url");
    const wasFinal = !existing._draft;

    // A submitted form changes only through "resubmit"; background draft saves leave it untouched.
    if (wasFinal && data.draft) return { ok: true, id: existing._id, shareToken };

    // After the free edits are used up, each further edit needs admin approval.
    const approved = existing.edit_request?.status === "approved";
    if (wasFinal && !user.isAdmin && existing.edit_count >= FREE_EDIT_LIMIT && !approved) {
      return {
        ok: false,
        error: `This submission has already been edited ${FREE_EDIT_LIMIT} times. Request edit approval from the Office of Academic Affairs.`,
      };
    }

    await submissions.updateOne(
      { _id: toObjectId(existing._id)! },
      {
        $set: {
          // Submitter fields stay with the original owner, even when an admin edits.
          identity: {
            submitterEmail: existing.identity.submitterEmail || user.email,
            submitterName: existing.identity.submitterName || user.name,
            ...data.identity,
          },
          programs: [],
          ...(data.form_type === "readiness" ? { hodChecklist } : { hodReport }),
          form_type: data.form_type,
          _draft: data.draft,
          timestamp,
          share_token: shareToken,
          edit_count: existing.edit_count + (wasFinal ? 1 : 0),
          // An approval is used up by the edit it allowed.
          ...(wasFinal && approved ? { edit_request: null } : {}),
        },
      },
    );
    revalidatePath("/", "layout");
    return { ok: true, id: existing._id, shareToken };
  }

  const shareToken = randomBytes(16).toString("base64url");
  const result = await submissions.insertOne({
    identity: { submitterEmail: user.email, submitterName: user.name, ...data.identity },
    programs: [],
    ...(data.form_type === "readiness" ? { hodChecklist } : { hodReport }),
    form_type: data.form_type,
    _draft: data.draft,
    timestamp,
    share_token: shareToken,
    edit_count: 0,
  });
  revalidatePath("/", "layout");
  return { ok: true, id: String(result.insertedId), shareToken };
}

export async function deleteSubmission(id: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  const existing = await getSubmission(id);
  if (!existing) return { ok: false, error: "This submission no longer exists." };
  if (!canEditSubmission(user, existing)) {
    return { ok: false, error: "Only the person who created this submission can delete it." };
  }
  await collections.submissions().deleteOne({ _id: toObjectId(id)! });
  await collections.facultySubmissions().deleteMany({ parent_submission_id: id });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Ask an admin to allow another edit once the free edits are used up. */
export async function requestEdit(id: string, comment: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  const existing = await getSubmission(id);
  if (!existing || !canEditSubmission(user, existing)) return { ok: false, error: "Submission not found." };
  if (!comment.trim()) return { ok: false, error: "Say briefly what you need to change." };

  await collections.submissions().updateOne(
    { _id: toObjectId(id)! },
    { $set: { edit_request: { pending: true, status: "pending", comment: comment.trim().slice(0, 2000), timestamp: nowStamp() } } },
  );
  revalidatePath("/", "layout");
  return { ok: true };
}
