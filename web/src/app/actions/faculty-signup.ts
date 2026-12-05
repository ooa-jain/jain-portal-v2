"use server";

import { z } from "zod";
import { collections } from "@/lib/db";
import { getSubmissionByToken } from "@/lib/data";
import { logActivity } from "@/lib/departments";
import { startSessionFor } from "@/lib/login";
import { hashPassword, passwordProblem } from "@/lib/password";
import type { ActionResult } from "@/lib/types";
import { nowStamp } from "@/lib/utils";

/*
 * Faculty create their own login from the checklist link their HOD shared:
 * name, any email address they use, and a password. No emailed code. Only new
 * addresses can register this way; an existing account logs in instead.
 */

const emailSchema = z.string().trim().toLowerCase().email().max(200);

export async function registerFaculty(
  token: string,
  nameInput: string,
  emailInput: string,
  password: string,
): Promise<ActionResult<{ redirectTo: string }>> {
  const name = z.string().trim().min(2).max(120).safeParse(nameInput);
  if (!name.success) return { ok: false, error: "Enter your full name." };
  const parsedEmail = emailSchema.safeParse(emailInput);
  if (!parsedEmail.success) return { ok: false, error: "Enter a valid email address." };
  const email = parsedEmail.data;
  const problem = passwordProblem(password);
  if (problem) return { ok: false, error: problem };

  const parent = await getSubmissionByToken(token);
  if (!parent || !parent.identity.dept) return { ok: false, error: "This link is no longer valid. Ask your HOD for a new one." };
  if (await collections.users().findOne({ email })) {
    return { ok: false, error: "You already have a login with this email. Log in instead; if you have forgotten the password, ask your HOD or the Office of Academic Affairs." };
  }

  try {
    await collections.users().insertOne({
      name: name.data,
      email,
      role: "faculty",
      department: parent.identity.dept,
      password: await hashPassword(password),
      auth_provider: "faculty_link",
      invited_by: parent.identity.hodEmail,
      invited_by_name: parent.identity.hodName,
      created_via_submission: parent._id,
      created_at: nowStamp(),
      first_time_login: false,
      can_readiness: false,
      can_closure: false,
      can_iea: false,
    });
  } catch {
    return { ok: false, error: "You already have a login with this email. Log in instead." };
  }
  await logActivity(email, "faculty.registered", parent.identity.dept);
  await startSessionFor({ email, name: name.data, picture: "" });
  return { ok: true, redirectTo: `/checklists/${encodeURIComponent(token)}` };
}
