"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { collections } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import {
  canEditSubmission,
  canViewSubmission,
  getSubmission,
  getSubmissionByToken,
  toObjectId,
} from "@/lib/data";
import { MODULES, facultySectionsFor } from "@/lib/constants";
import { env } from "@/lib/env";
import { publicBaseUrl } from "@/lib/base-url";
import { logActivity } from "@/lib/departments";
import { esc, sendEmail } from "@/lib/mail";
import type { ActionResult } from "@/lib/types";
import { nowStamp } from "@/lib/utils";

const text = (max: number) => z.string().trim().max(max).default("");

const facultySchema = z.object({
  shareToken: z.string().min(1),
  facultyName: z.string().trim().min(1).max(200),
  facultyEmail: z.string().trim().toLowerCase().email().max(200),
  courses: z
    .array(
      z.object({
        courseName: z.string().trim().min(1).max(300),
        courseCode: z.string().trim().min(1).max(60),
        // The programme the course is taught in, which may belong to another department.
        program: z.string().trim().min(1).max(200),
        yearSem: text(60),
        noOfStudents: text(20),
        // Every course keeps its own answers.
        checklist: z.record(z.string(), z.object({ status: text(10), remark: text(2000) })).default({}),
        attachments: z
          .array(z.object({ name: text(300), url: z.string().trim().regex(/^\/static\/uploads\/[A-Za-z0-9_./-]+$/).max(500) }))
          .max(20)
          .default([]),
        remarks: text(2000),
      }),
    )
    .min(1)
    .max(20),
});

export type FacultyPayload = z.input<typeof facultySchema>;

/** Faculty submit their checklist through the HOD's share link, signed in or not. */
export async function submitFacultyChecklist(
  input: FacultyPayload,
): Promise<ActionResult<{ saved: number; autoTicked: number }>> {
  const parsed = facultySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Enter a name, code and programme for every course." };
  }
  const data = parsed.data;
  // Signed in: the response is filed under the account, whatever the form says.
  const signedIn = await getCurrentUser();
  // Faculty register (first time) or log in, then fill the checklist.
  if (!signedIn) return { ok: false, error: "Register or log in first, then fill the checklist." };
  if (signedIn && !signedIn.impersonatedBy) {
    data.facultyEmail = signedIn.email;
    data.facultyName = signedIn.name || data.facultyName;
  }

  const parent = await getSubmissionByToken(data.shareToken);
  if (!parent) return { ok: false, error: "This link is no longer valid. Ask your HOD for a new one." };
  // Faculty may teach in another department's programme, so any faculty account can answer a link it
  // was given; the response goes to that department's HOD. Other HODs cannot file into it.
  if (!signedIn.isAdmin && !signedIn.isFaculty && signedIn.department !== parent.identity.dept) {
    return { ok: false, error: `This checklist is for ${parent.identity.dept}. Your account belongs to ${signedIn.department || "no department"}.` };
  }
  const codes = data.courses.map((c) => c.courseCode.toUpperCase());
  if (new Set(codes).size !== codes.length) return { ok: false, error: "Each course code can appear only once." };

  const itemIds = facultySectionsFor(parent.form_type).flatMap((s) => s.items.map((i) => i.id));

  const faculty = collections.facultySubmissions();
  const { documentsForCourse } = await import("@/lib/documents");
  const { docType } = await import("@/lib/constants");
  const autoTicked: string[] = [];
  for (const course of data.courses) {
    // Documents already in the library answer their checklist items, so nothing is uploaded twice.
    const courseChecklist: Record<string, { status: string; remark: string }> = {};
    for (const id of itemIds) courseChecklist[id] = course.checklist[id] ?? { status: "", remark: "" };
    const onFile = await documentsForCourse(parent.identity.dept, course.courseCode, parent.identity.semester);
    for (const libraryDoc of onFile) {
      for (const itemId of docType(libraryDoc.doc_type)?.answers ?? []) {
        const answer = courseChecklist[itemId];
        if (answer && !answer.status) {
          courseChecklist[itemId] = { status: "Yes", remark: `On file in the document library: ${libraryDoc.file_name}` };
          autoTicked.push(itemId);
        }
      }
    }
    const doc = {
      parent_submission_id: parent._id,
      share_token: data.shareToken,
      form_type: parent.form_type,
      dept: parent.identity.dept,
      campus: parent.identity.campus,
      semester: parent.identity.semester,
      ac_year: parent.identity.acYear,
      hod_name: parent.identity.hodName,
      hod_email: parent.identity.hodEmail,
      faculty_name: data.facultyName,
      faculty_email: data.facultyEmail,
      course_name: course.courseName,
      course_code: course.courseCode,
      program: course.program,
      year_sem: course.yearSem,
      no_of_students: course.noOfStudents,
      checklist: courseChecklist,
      attachments: course.attachments,
      course_remarks: course.remarks,
      faculty_dept: signedIn.department && signedIn.department !== parent.identity.dept ? signedIn.department : "",
      hod_remarks: "",
      hod_review_status: "pending",
      timestamp: nowStamp(),
    };
    // Re-submitting the same course replaces the earlier response.
    await faculty.updateOne(
      {
        parent_submission_id: parent._id,
        faculty_email: data.facultyEmail,
        course_code: course.courseCode,
      },
      { $set: doc },
      { upsert: true },
    );
  }

  const label = MODULES[parent.form_type].label;
  const courseList = data.courses.map((c) => `${esc(c.courseName)} (${esc(c.courseCode)})`).join(", ");
  // Emails are a courtesy; a mail failure must not fail the submission.
  await Promise.all([
    parent.identity.hodEmail
      ? sendEmail(
          parent.identity.hodEmail,
          `Faculty ${label} checklist received — ${data.facultyName}`,
          `<p>Dear ${esc(parent.identity.hodName || "HOD")},</p>
           <p><strong>${esc(data.facultyName)}</strong> has submitted the faculty ${esc(label)} checklist for: ${courseList}.</p>
           <p>Sign in to the portal to review it.</p>`,
        )
      : Promise.resolve(false),
    sendEmail(
      data.facultyEmail,
      `Your ${label} checklist was received`,
      `<p>Dear ${esc(data.facultyName)},</p>
       <p>Your faculty ${esc(label)} checklist for ${courseList} has been received and shared with your HOD.</p>`,
    ),
  ]);

  return { ok: true, saved: data.courses.length, autoTicked: [...new Set(autoTicked)].length };
}

async function loadFacultyForUser(facultyId: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Your session has expired. Please sign in again." };
  const _id = toObjectId(facultyId);
  if (!_id) return { ok: false as const, error: "Faculty response not found." };
  const doc = await collections.facultySubmissions().findOne({ _id });
  if (!doc) return { ok: false as const, error: "Faculty response not found." };
  const parent = await getSubmission(String(doc.parent_submission_id));
  if (!parent) return { ok: false as const, error: "The HOD submission for this response no longer exists." };
  return { ok: true as const, user, _id, parent };
}

export async function reviewFaculty(
  facultyId: string,
  decision: "pending" | "approved" | "reviewed" | "needs_changes",
  remarks: string,
): Promise<ActionResult> {
  // "reviewed" is the older name for approved.
  const status = decision === "reviewed" ? "approved" : decision;
  if (status === "needs_changes" && !remarks.trim()) return { ok: false, error: "Say what needs to change, so the faculty member can fix it." };
  const ctx = await loadFacultyForUser(facultyId);
  if (!ctx.ok) return { ok: false, error: ctx.error };
  if (!canViewSubmission(ctx.user, ctx.parent)) return { ok: false, error: "You cannot review this response." };

  await collections.facultySubmissions().updateOne(
    { _id: ctx._id },
    {
      $set: {
        hod_remarks: remarks.trim().slice(0, 4000),
        hod_review_status: status,
        reviewed_at: nowStamp(),
        reviewed_by: ctx.user.name || ctx.user.email,
      },
    },
  );
  revalidatePath("/", "layout");

  if (status !== "pending") {
    const doc = await collections.facultySubmissions().findOne({ _id: ctx._id });
    const to = String(doc?.faculty_email ?? "");
    if (to && to !== ctx.user.email) {
      const label = MODULES[ctx.parent.form_type].label;
      await sendEmail(
        to,
        status === "approved" ? `Approved: your ${label} checklist for ${String(doc?.course_code ?? "")}` : `Changes needed: your ${label} checklist`,
        `<p>Dear ${esc(String(doc?.faculty_name ?? "") || "Faculty")},</p>
         <p>${esc(ctx.user.name || "Your HOD")} has ${status === "approved" ? "approved" : "asked for changes to"} your faculty ${esc(label)}
         checklist for <strong>${esc(String(doc?.course_code ?? ""))}</strong>.</p>
         ${remarks.trim() ? `<p><strong>Remarks:</strong> ${esc(remarks.trim())}</p>` : ""}
         ${status === "needs_changes" && ctx.parent.share_token ? `<p>Open the same checklist link to update your answers: <a href="${await publicBaseUrl()}/faculty-form/${ctx.parent.share_token}">open checklist</a>.</p>` : ""}`,
      );
    }
  }
  return { ok: true };
}

export async function deleteFaculty(facultyId: string): Promise<ActionResult> {
  const ctx = await loadFacultyForUser(facultyId);
  if (!ctx.ok) return { ok: false, error: ctx.error };
  if (!canEditSubmission(ctx.user, ctx.parent)) return { ok: false, error: "You cannot delete this response." };

  await collections.facultySubmissions().deleteOne({ _id: ctx._id });
  revalidatePath("/", "layout");
  return { ok: true };
}

const recipientsSchema = z
  .array(z.object({ name: text(200), email: z.string().trim().toLowerCase().email().max(200) }))
  .min(1)
  .max(100);

/** Email the faculty share link to a list of recipients. */
export async function sendFacultyLink(
  submissionId: string,
  recipients: { name: string; email: string }[],
): Promise<ActionResult<{ sent: string[]; failed: string[] }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  const sub = await getSubmission(submissionId);
  if (!sub || !canEditSubmission(user, sub)) return { ok: false, error: "Submission not found." };
  if (!sub.share_token) return { ok: false, error: "Save the form first to create a faculty link." };

  const parsed = recipientsSchema.safeParse(recipients);
  if (!parsed.success) return { ok: false, error: "Enter at least one valid email address." };
  if (!env.mail) return { ok: false, error: "Email is not set up on the server. Copy the link and share it yourself." };

  const url = `${await publicBaseUrl()}/faculty-form/${sub.share_token}`;
  const label = MODULES[sub.form_type].label;
  const hod = sub.identity.hodName || "Your HoD";
  const sent: string[] = [];
  const failed: string[] = [];
  for (const recipient of parsed.data) {
    const ok = await sendEmail(
      recipient.email,
      `${hod} has sent you the faculty ${label} checklist link — ${sub.identity.dept}`,
      `<p>Dear ${esc(recipient.name || "Faculty")},</p>
       <p><strong>${esc(hod)}</strong>, Head of <strong>${esc(sub.identity.dept)}</strong>, has sent you the link to the faculty
       ${esc(label)} checklist for <strong>${esc(sub.identity.semester)}</strong>${sub.identity.hodDeadline ? `. Please fill it by <strong>${esc(sub.identity.hodDeadline)}</strong>` : ""}.</p>
       <p>The first time, register with your name, your email and a new password; after that, log in with them.</p>
       <p><a href="${url}" style="display:inline-block;background:#0e2a5c;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:700">Open checklist</a></p>
       <p style="font-size:12px;color:#5b6785;word-break:break-all">${url}</p>`,
    );
    (ok ? sent : failed).push(recipient.email);
  }
  if (sent.length) {
    const at = nowStamp();
    const oid = toObjectId(sub._id);
    if (oid) {
      // Keep one entry per address: the latest send.
      await collections.submissions().updateOne({ _id: oid }, { $pull: { link_sent: { email: { $in: sent } } } } as never);
      await collections.submissions().updateOne({ _id: oid }, { $push: { link_sent: { $each: sent.map((email) => ({ email, at })) } } } as never);
    }
    await logActivity(user.email, "faculty.link_sent", `${sub.identity.dept}: ${sent.length} faculty`);
  }
  return { ok: true, sent, failed };
}
