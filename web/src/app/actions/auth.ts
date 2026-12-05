"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { Document } from "mongodb";
import { collections } from "@/lib/db";
import { getCurrentUser, isAdminEmail, isAllowedEmail, verifyFirebaseToken } from "@/lib/auth";
import { destroySession } from "@/lib/session";
import { env } from "@/lib/env";
import type { ActionResult } from "@/lib/types";
import { startSessionFor } from "@/lib/login";
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { nowStamp, str } from "@/lib/utils";
import { getDepartmentNames, logActivity, markDepartmentSignedIn } from "@/lib/departments";

export async function signInWithGoogle(idToken: string): Promise<ActionResult<{ redirectTo: string }>> {
  // Google sign-in is off: it would let any university Google account create a login.
  // Set GOOGLE_LOGIN=1 only if it is offered again (with department set by an admin).
  if (process.env.GOOGLE_LOGIN !== "1") return { ok: false, error: "Sign in with your email and password." };
  if (!idToken) return { ok: false, error: "Missing sign-in token." };

  let identity;
  try {
    identity = await verifyFirebaseToken(idToken);
  } catch (error) {
    console.error("[auth] Google sign-in verification failed:", error);
    return { ok: false, error: "Could not verify Google sign-in. Please try again." };
  }

  if (!isAllowedEmail(identity.email)) {
    return {
      ok: false,
      error: `Please sign in with your @${env.allowedDomain} account.`,
    };
  }

  await startSessionFor(identity);
  const admin = await isAdminEmail(identity.email);
  return { ok: true, redirectTo: admin ? "/admin" : "/" };
}

export async function signOut() {
  const user = await getCurrentUser();
  if (user) await logActivity(user.email, "logout");
  await destroySession();
  redirect("/login");
}

export async function updateDepartment(department: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in again." };
  if (user.isDemo) return { ok: false, error: "Demo accounts stay in the demo department." };
  // The department decides whose data an account sees, so only the Office of
  // Academic Affairs sets it (Users & Access). Faculty get theirs from the HOD's link.
  if (!user.isAdmin) {
    return { ok: false, error: "Only the Office of Academic Affairs can set your department. Please ask them." };
  }
  if (!(await getDepartmentNames()).includes(department)) return { ok: false, error: "Choose a department from the list." };

  await collections
    .users()
    .updateOne({ email: user.email }, { $set: { department, first_time_login: false } });
  revalidatePath("/", "layout");
  return { ok: true };
}

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

/**
 * Password sign-in. Departments sign in with their username (the department
 * code, e.g. "BNG_sos_btg"); people sign in with their email. Both are stored
 * lower-case in `users.email`.
 */
export async function signInWithPassword(
  emailInput: string,
  password: string,
  remember = true,
  next = "",
): Promise<ActionResult<{ redirectTo: string }>> {
  const email = str(emailInput).trim().toLowerCase();
  if (!email || !password) return { ok: false, error: "Enter your username or email, and your password." };
  if (password.length > 200 || email.length > 200) return { ok: false, error: "Username or password is incorrect." };

  const users = collections.users();
  const user = await users.findOne({ email });
  const stored = str(user?.password);

  const lockedUntil = user?.lock_until ? new Date(str(user.lock_until)) : null;
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((lockedUntil.getTime() - Date.now()) / 60000);
    return { ok: false, error: `Too many wrong attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }

  // Always run one hash check, so a missing account takes as long as a wrong password.
  const valid = await verifyPassword(password, stored || DUMMY_HASH);
  if (!user || !stored || !valid) {
    if (user) {
      const failures = (Number(user.failed_logins) || 0) + 1;
      await users.updateOne(
        { _id: user._id },
        failures >= MAX_FAILURES
          ? { $set: { failed_logins: 0, lock_until: new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() } }
          : { $set: { failed_logins: failures } },
      );
    }
    await logActivity(email, "login.failed");
    if (user && !stored) {
      return { ok: false, error: "This account has no password yet. Ask the Office of Academic Affairs to set one." };
    }
    return { ok: false, error: "Username or password is incorrect." };
  }

  await users.updateOne({ _id: user._id }, { $set: { failed_logins: 0, lock_until: null } });
  if (user.kind === "department") await markDepartmentSignedIn(email);
  await logActivity(email, "login.ok");
  await startSessionFor({ email, name: str(user.name) || email.split("@")[0], picture: "" }, remember);
  // Only same-site paths, e.g. back to the checklist link the user came from.
  if (/^\/(?!\/)[\w\-./?=&%]*$/.test(next)) return { ok: true, redirectTo: next };
  return { ok: true, redirectTo: (await isAdminEmail(email)) ? "/admin" : "/" };
}

/** Signed-in users can set or change their own password. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  if (user.impersonatedBy) return { ok: false, error: "You cannot change a password while viewing as another user." };
  if (user.isDemo) return { ok: false, error: "Demo accounts cannot set a password." };
  const problem = passwordProblem(newPassword);
  if (problem) return { ok: false, error: problem };

  const doc = await collections.users().findOne({ email: user.email });
  const stored = str(doc?.password);
  // An account that already has a password must confirm the current one.
  if (stored && !(await verifyPassword(currentPassword, stored))) {
    return { ok: false, error: "Your current password is incorrect." };
  }
  await collections.users().updateOne(
    { email: user.email },
    { $set: { password: await hashPassword(newPassword), password_changed_at: nowStamp(), failed_logins: 0, lock_until: null } },
  );
  return { ok: true };
}

/**
 * A department's first sign-in: the HoD's full name and university email,
 * and optionally a new password. Until this is done the portal shows only
 * this step.
 */
export async function completeDepartmentProfile(input: { hodName: string; email: string; newPassword?: string }): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  if (!user.isDepartment || user.impersonatedBy) return { ok: false, error: "Only a department login completes this step." };

  const hodName = str(input.hodName).trim().replace(/\s+/g, " ");
  if (hodName.length < 3 || hodName.length > 120) return { ok: false, error: "Enter the HoD's full name." };
  const email = str(input.email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return { ok: false, error: "Enter a valid email address." };
  if (!email.endsWith(`@${env.allowedDomain}`)) return { ok: false, error: `Use the HoD's Jain University email (ending @${env.allowedDomain}).` };
  const newPassword = str(input.newPassword);
  if (newPassword) {
    const problem = passwordProblem(newPassword);
    if (problem) return { ok: false, error: problem };
  }

  const now = nowStamp();
  await collections.users().updateOne(
    { email: user.email },
    {
      $set: {
        name: hodName,
        contact_email: email,
        profile_completed_at: now,
        ...(newPassword ? { password: await hashPassword(newPassword), password_changed_at: now } : {}),
      },
    },
  );
  await collections.departments().updateOne(
    { _id: user.email as unknown as Document["_id"] },
    { $set: { hod_name: hodName, hod_email: email, updated_at: now }, $unset: newPassword ? { issued_password: "" } : {} },
  );
  await logActivity(user.email, "department.profile", `${hodName} <${email}>${newPassword ? ", password changed" : ""}`);
  revalidatePath("/", "layout");
  return { ok: true };
}
