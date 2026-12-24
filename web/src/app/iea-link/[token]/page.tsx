import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { LinkIcon } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getSettings } from "@/lib/data";
import { grantIeaThroughLink, ieaLinkIsLive } from "@/lib/iea-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { FacultyAuth } from "@/app/faculty-form/[token]/faculty-auth";

export const metadata: Metadata = { title: "Innovation & Emerging Areas", robots: { index: false } };

/** The Office's IEA link: register once (or log in), then fill IEA. */
export default async function IeaLinkPage({ params }: PageProps<"/iea-link/[token]">) {
  const { token } = await params;
  const [live, settings] = await Promise.all([ieaLinkIsLive(token), getSettings()]);

  if (!live || !settings.iea_enabled) {
    return (
      <div className="page-grid flex min-h-svh flex-col">
        <header className="border-b bg-topbar">
          <div className="mx-auto flex h-16 w-full max-w-3xl items-center gap-3 px-4 sm:px-6">
            <Image src="/brand/jain-logo.png" alt="JAIN (Deemed-to-be University)" width={900} height={223} className="h-9 w-auto" priority />
            <span className="border-l pl-3 text-[13px] font-bold uppercase tracking-[0.08em] text-primary">Jain OOA Portal</span>
            <ThemeToggle className="ml-auto" />
          </div>
        </header>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
          <div className="rounded-xl border bg-card p-10 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-destructive-soft text-destructive"><LinkIcon className="size-5" /></span>
            <h1 className="mt-4 text-xl font-semibold">{live ? "IEA is closed right now" : "This IEA link is not active"}</h1>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              Ask the Office of Academic Affairs for the current Innovation &amp; Emerging Areas link.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const user = await getCurrentUser();
  if (user?.isAdmin) redirect("/admin/iea");
  if (user) {
    await grantIeaThroughLink(user.email);
    redirect("/iea");
  }

  return (
    <main className="relative flex-1 bg-background text-foreground">
      <ThemeToggle className="absolute right-4 top-4 z-20 md:left-4 md:right-auto" />
      <FacultyAuth token={token} dept="" hodName="" checklistName="IEA form" ieaLink />
    </main>
  );
}
