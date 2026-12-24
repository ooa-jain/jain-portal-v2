"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { collections } from "@/lib/db";
import { logActivity } from "@/lib/departments";
import { createIeaLink, ieaLinkIsLive, setIeaLinkEnabled } from "@/lib/iea-link";
import { startSessionFor } from "@/lib/login";
import { hashPassword, passwordProblem } from "@/lib/password";
import type { ActionResult } from "@/lib/types";
import { nowStamp } from "@/lib/utils";

async function admin() {
  const user = await getCurrentUser();
  return user?.isAdmin && !user.impersonatedBy ? user : null;
}

/** Admin: make the IEA link, or replace it (the old one stops working). */
export async function newIeaLink(): Promise<ActionResult<{ token: string }>> {
  const me = await admin();
  if (!me) return { ok: false, error: "Admin access is required." };
  const link = await createIeaLink(me.email);
  await logActivity(me.email, "iea.link_created");
  revalidatePath("/admin/iea");
  return { ok: true, token: link.token };
}

/** Admin: switch the link off or back on. */
export async function switchIeaLink(enabled: boolean): Promise<ActionResult> {
  const me = await admin();
  if (!me) return { ok: false, error: "Admin access is required." };
  await setIeaLinkEnabled(enabled);
  await logActivity(me.email, enabled ? "iea.link_on" : "iea.link_off");
  revalidatePath("/admin/iea");
  return { ok: true };
}

/** Someone with the link registers: name, any email, a new password. */
export async function registerThroughIeaLink(token: string, nameInput: string, emailInput: string, password: string): Promise<ActionResult<{ redirectTo: string }>> {
  if (!(await ieaLinkIsLive(token))) return { ok: false, error: "This IEA link is no longer active. Ask the Office of Academic Affairs for the current one." };
  const name = z.string().trim().min(2).max(120).safeParse(nameInput);
  if (!name.success) return { ok: false, error: "Enter your full name." };
  const email = z.string().trim().toLowerCase().email().max(200).safeParse(emailInput);
  if (!email.success) return { ok: false, error: "Enter a valid email address." };
  const problem = passwordProblem(password);
  if (problem) return { ok: false, error: problem };
  if (await collections.users().findOne({ email: email.data })) {
    return { ok: false, error: "You already have a login with this email. Log in instead." };
  }
  try {
    await collections.users().insertOne({
      name: name.data,
      email: email.data,
      role: "faculty",
      department: "",
      password: await hashPassword(password),
      auth_provider: "iea_link",
      iea_link_granted: true,
      iea_link_at: nowStamp(),
      created_at: nowStamp(),
      first_time_login: false,
      can_readiness: false,
      can_closure: false,
      can_iea: true,
    });
  } catch {
    return { ok: false, error: "You already have a login with this email. Log in instead." };
  }
  await logActivity(email.data, "iea.registered");
  await startSessionFor({ email: email.data, name: name.data, picture: "" });
  return { ok: true, redirectTo: "/iea" };
}
