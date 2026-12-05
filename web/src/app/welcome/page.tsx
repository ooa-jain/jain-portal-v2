import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDepartment } from "@/lib/departments";
import { env } from "@/lib/env";
import { ThemeToggle } from "@/components/theme-toggle";
import { WelcomeForm } from "./welcome-form";

export const metadata: Metadata = { title: "Set up your department", robots: { index: false } };

/** A department login's first sign-in: who the HoD is, and where mail should go. */
export default async function WelcomePage() {
  const user = await requireUser();
  if (!user.needsProfile) redirect("/");
  const dept = await getDepartment(user.email);
  const knownEmail = user.contactEmail.endsWith(`@${env.allowedDomain}`) ? user.contactEmail : "";

  return (
    <div className="page-grid flex min-h-svh flex-col">
      <header className="border-b bg-topbar">
        <div className="mx-auto flex h-16 w-full max-w-2xl items-center gap-3 px-4 sm:px-6">
          <Image src="/brand/jain-logo.png" alt="JAIN (Deemed-to-be University)" width={900} height={223} className="h-9 w-auto" priority />
          <span className="border-l pl-3 text-[13px] font-bold uppercase tracking-[0.08em] text-primary">Jain OOA Portal</span>
          <ThemeToggle className="ml-auto" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
        <WelcomeForm
          department={user.department}
          username={dept?.username || user.email}
          domain={env.allowedDomain}
          initialName={dept?.hodName || (user.name !== user.department ? user.name : "")}
          initialEmail={dept?.hodEmail?.endsWith(`@${env.allowedDomain}`) ? dept.hodEmail : knownEmail}
        />
      </main>
    </div>
  );
}
