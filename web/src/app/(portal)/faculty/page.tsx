import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireDepartmentUser } from "@/lib/auth";
import { getSettings } from "@/lib/data";
import { getFacultyRoster, type FacultyStage, type StageState } from "@/lib/faculty-roster";
import { currentSemester, semesterChoices, semesterLabel } from "@/lib/semester";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyRow, Notice, PageHeader, Stat } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { SemesterSelect } from "../admin/semester-select";

export const metadata: Metadata = { title: "My Faculty" };

const STATE: Record<StageState, { label: string; variant: "muted" | "outline" | "warning" | "success" | "destructive" }> = {
  not_started: { label: "Not started", variant: "outline" },
  opened: { label: "Opened, not submitted", variant: "muted" },
  submitted: { label: "Awaiting your review", variant: "warning" },
  approved: { label: "Approved", variant: "success" },
  needs_changes: { label: "Sent back", variant: "destructive" },
};

function StageCell({ stage }: { stage: FacultyStage }) {
  const s = STATE[stage.state];
  return (
    <span className="flex flex-col items-start gap-1">
      <Badge variant={s.variant}>{s.label}</Badge>
      {stage.courses > 0 && (
        <span className="text-[11.5px] text-muted-foreground">
          {stage.courses} course{stage.courses === 1 ? "" : "s"}
          {stage.lastAt ? ` · ${formatDateTime(stage.lastAt)}` : ""}
        </span>
      )}
    </span>
  );
}

/** The HoD's view of their faculty: who has registered, when they last logged in, and how far each has got. */
export default async function MyFacultyPage({ searchParams }: PageProps<"/faculty">) {
  const user = await requireDepartmentUser();
  if (user.isAdmin) redirect("/admin");
  const params = await searchParams;
  const settings = await getSettings();
  const options = semesterChoices(settings.enabled_years, settings.enabled_semesters, new Date(), currentSemester());
  const semester = typeof params.semester === "string" && options.includes(params.semester) ? params.semester : currentSemester();

  if (!user.department) {
    return (
      <>
        <PageHeader title="My Faculty" />
        <Notice tone="warning" title="Your department is not set yet">Ask the Office of Academic Affairs to set it.</Notice>
      </>
    );
  }

  const roster = await getFacultyRoster(user.department, semester);
  const loggedIn = roster.filter((f) => f.lastLogin).length;
  const filed = roster.filter((f) => f.readiness.courses + f.closure.courses > 0).length;
  const waiting = roster.reduce((n, f) => n + f.readiness.pending + f.closure.pending, 0);
  const review = (email: string) => `/analysis?q=${encodeURIComponent(email)}&semester=${encodeURIComponent(semester)}`;

  return (
    <>
      <PageHeader
        eyebrow={user.department}
        title="My Faculty"
        description={`Who has registered, when they last logged in, and how far each has got with the faculty checklists for the ${semesterLabel(semester)}.`}
        actions={<SemesterSelect value={semester} options={options} path="/faculty" />}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Faculty" value={roster.length} hint="Registered or answered before" />
        <Stat label="Logged in" value={loggedIn} hint="Have signed in at least once" />
        <Stat label="Filed this semester" value={filed} tone="success" hint="At least one course in" progress={roster.length ? (filed / roster.length) * 100 : 0} />
        <Stat label="Awaiting your review" value={waiting} tone={waiting ? "danger" : "default"} hint={<Link href="/analysis?status=pending" className="underline">Review now</Link>} />
      </div>

      <Card className="overflow-hidden">
        <Table>
          <THead>
            <tr><TH>Faculty</TH><TH>Last logged in</TH><TH>Readiness checklist</TH><TH>Closure checklist</TH><TH /></tr>
          </THead>
          <TBody>
            {roster.length === 0 ? (
              <EmptyRow colSpan={5}>
                No faculty yet. Share the faculty checklist link from your readiness or closure form; each faculty member registers once and then appears here.
              </EmptyRow>
            ) : (
              roster.map((f) => (
                <TR key={f.email}>
                  <TD>
                    <span className="block font-semibold">{f.name}</span>
                    <span className="block text-[12px] text-muted-foreground">{f.email}</span>
                    {f.homeDept && f.homeDept !== user.department && (
                      <span className="block text-[11.5px] text-muted-foreground">From {f.homeDept}</span>
                    )}
                  </TD>
                  <TD className="whitespace-nowrap text-[13px]">
                    {f.lastLogin ? formatDateTime(f.lastLogin) : <span className="text-muted-foreground">{f.registered ? "Never" : "No login"}</span>}
                  </TD>
                  <TD><StageCell stage={f.readiness} /></TD>
                  <TD><StageCell stage={f.closure} /></TD>
                  <TD className="text-right">
                    {f.readiness.courses + f.closure.courses > 0 && (
                      <Button variant="outline" size="sm" asChild><Link href={review(f.email)}>Review</Link></Button>
                    )}
                  </TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>
    </>
  );
}
