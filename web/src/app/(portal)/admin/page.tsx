import type { Metadata } from "next";
import Link from "next/link";
import { Download, Upload } from "lucide-react";
import { collections } from "@/lib/db";
import { getSettings, listFormSubmissions } from "@/lib/data";
import { listActivity, listDepartments } from "@/lib/departments";
import { LISTED_MODULE_KEYS, MODULES } from "@/lib/constants";
import { currentAcademicYear, semesterChoices, semesterLabel } from "@/lib/semester";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyRow, PageHeader, Stat } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime, formatDeadline, isDeadlinePassed } from "@/lib/utils";
import { SemesterSelect } from "./semester-select";

export const metadata: Metadata = { title: "Admin dashboard" };

/** The four stages a department goes through in a semester. */
const STAGES = [
  { key: "readiness", label: "Readiness (HoD)" },
  { key: "readinessFaculty", label: "Readiness faculty responses" },
  { key: "closure", label: "Closure (HoD)" },
  { key: "closureFaculty", label: "Closure faculty responses" },
] as const;
type StageKey = (typeof STAGES)[number]["key"];

/** The semester running today: July–December is Odd, January–June is Even. */
function currentSemester(now = new Date()) {
  return `${now.getMonth() >= 6 ? "Odd" : "Even"} ${currentAcademicYear(now)}`;
}

function Bar({ value, total }: { value: number; total: number }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <span className="flex items-center gap-3">
      <span className="block h-1.5 flex-1 rounded-full bg-secondary">
        <span className="block h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </span>
      <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-muted-foreground">{value} / {total}</span>
    </span>
  );
}

export default async function AdminDashboardPage({ searchParams }: PageProps<"/admin">) {
  const params = await searchParams;
  const settings = await getSettings();
  const options = semesterChoices(settings.enabled_years, settings.enabled_semesters, new Date(), currentSemester());
  const semester = typeof params.semester === "string" && options.includes(params.semester) ? params.semester : currentSemester();

  const [departments, submissions, activity, accessPending, editPending, users, facultyPending] = await Promise.all([
    listDepartments({ active: { $ne: false } }),
    listFormSubmissions({ "identity.semester": semester }),
    listActivity(8),
    collections.accessRequests().countDocuments({ status: "pending" }),
    collections.submissions().countDocuments({ "edit_request.status": "pending" }),
    collections.users().estimatedDocumentCount(),
    collections.facultySubmissions().countDocuments({ semester, hod_review_status: "pending" }),
  ]);

  // Which stages each department has reached this semester (a final submission counts; a draft does not).
  const reached = new Map<string, Set<StageKey>>();
  for (const sub of submissions) {
    const stages = reached.get(sub.identity.dept) ?? new Set<StageKey>();
    if (!sub._draft) stages.add(sub.form_type);
    if ((sub.faculty_submission_count ?? 0) > 0) stages.add(sub.form_type === "readiness" ? "readinessFaculty" : "closureFaculty");
    reached.set(sub.identity.dept, stages);
  }
  const progress = (name: string) => reached.get(name)?.size ?? 0;
  const complete = departments.filter((d) => progress(d.name) === STAGES.length).length;
  const started = departments.filter((d) => progress(d.name) > 0 && progress(d.name) < STAGES.length).length;
  const campuses = [...new Set(departments.map((d) => d.campus))].filter(Boolean);
  const otherDepts = [...reached.keys()].filter((name) => !departments.some((d) => d.name === name));

  return (
    <>
      <PageHeader
        eyebrow="Office of Academic Affairs"
        title="Semester Readiness & Closure"
        description={`Where every department stands for the ${semesterLabel(semester)}, across Bengaluru and Kochi.`}
        actions={
          <>
            <SemesterSelect value={semester} options={options} />
            <Button variant="outline" asChild>
              <a href="/api/admin/export-all" download><Download />Export institution Excel</a>
            </Button>
            <Button asChild><Link href="/admin/departments"><Upload />Departments &amp; logins</Link></Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Departments" value={departments.length} hint="Active logins" />
        <Stat label="Complete" value={complete} tone="success" hint="All four stages in" progress={departments.length ? (complete / departments.length) * 100 : 0} />
        <Stat label="In progress" value={started} tone="warning" hint="Started, not finished" />
        <Stat label="Not started" value={departments.length - complete - started} tone="danger" hint="Nothing in for this semester" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>By campus</CardTitle></CardHeader>
          <div className="flex flex-col gap-4 px-6 pb-6">
            {campuses.length === 0 && <p className="text-sm text-muted-foreground">Import the department logins to see campuses here.</p>}
            {campuses.map((campus) => {
              const inCampus = departments.filter((d) => d.campus === campus);
              return (
                <div key={campus}>
                  <p className="mb-1.5 text-sm font-semibold">{campus} <span className="font-normal text-muted-foreground">· complete</span></p>
                  <Bar value={inCampus.filter((d) => progress(d.name) === STAGES.length).length} total={inCampus.length} />
                </div>
              );
            })}
          </div>
        </Card>
        <Card>
          <CardHeader><CardTitle>Stage completion</CardTitle></CardHeader>
          <div className="flex flex-col gap-3 px-6 pb-6">
            {STAGES.map((stage) => (
              <div key={stage.key} className="grid grid-cols-[minmax(0,13rem)_1fr] items-center gap-3 text-[13px]">
                <span>{stage.label}</span>
                <Bar value={departments.filter((d) => reached.get(d.name)?.has(stage.key)).length} total={departments.length} />
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Departments</CardTitle>
          <Button variant="outline" size="sm" asChild><Link href="/admin/departments">Manage</Link></Button>
        </CardHeader>
        <Table>
          <THead><tr><TH>Department</TH><TH>School</TH><TH>Campus</TH><TH>Progress</TH><TH>Stages in</TH><TH /></tr></THead>
          <TBody>
            {departments.length === 0 ? (
              <EmptyRow colSpan={6}>No departments yet. Open Departments &amp; logins and import the credential sheet.</EmptyRow>
            ) : (
              departments.map((d) => {
                const stages = reached.get(d.name) ?? new Set<StageKey>();
                return (
                  <TR key={d.key}>
                    <TD>
                      <span className="block font-semibold">{d.name}</span>
                      <span className="block font-mono text-[11.5px] text-muted-foreground">{d.username}</span>
                    </TD>
                    <TD className="text-[13px]">{d.school || "—"}</TD>
                    <TD><Badge variant={d.campus === "Kochi" ? "warning" : "default"}>{d.campus}</Badge></TD>
                    <TD className="min-w-40"><Bar value={stages.size} total={STAGES.length} /></TD>
                    <TD className="text-[12px] text-muted-foreground">{STAGES.filter((s) => stages.has(s.key)).map((s) => s.label).join(", ") || "—"}</TD>
                    <TD className="text-right">
                      <Button variant="outline" size="sm" asChild><Link href={`/admin/departments/${encodeURIComponent(d.key)}`}>Open</Link></Button>
                    </TD>
                  </TR>
                );
              })
            )}
          </TBody>
        </Table>
        {otherDepts.length > 0 && (
          <p className="border-t px-6 py-3 text-[12.5px] text-muted-foreground">
            Also filed this semester by departments without a login: {otherDepts.join(", ")}.
          </p>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <Card className="overflow-hidden">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent activity</CardTitle>
            <Link href="/admin/activity" className="text-sm text-link hover:underline">Full log</Link>
          </CardHeader>
          <Table>
            <THead><tr><TH>When</TH><TH>Who</TH><TH>Action</TH><TH>Detail</TH></tr></THead>
            <TBody>
              {activity.length === 0 ? <EmptyRow colSpan={4}>No activity yet.</EmptyRow> : activity.map((a) => (
                <TR key={a.id}>
                  <TD className="whitespace-nowrap font-mono text-[12px]">{formatDateTime(a.at)}</TD>
                  <TD className="text-[13px]">{a.who}</TD>
                  <TD><Badge variant={a.action === "login.failed" ? "destructive" : "muted"}>{a.action}</Badge></TD>
                  <TD className="text-[12.5px] text-muted-foreground">{a.target || "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader><CardTitle>Module windows</CardTitle></CardHeader>
            <ul className="flex flex-col gap-3 px-6 pb-6 text-sm">
              {LISTED_MODULE_KEYS.map((key) => {
                const meta = MODULES[key];
                const deadline = settings[meta.deadlineKey];
                return (
                  <li key={key} className="flex items-center justify-between gap-2">
                    <span>
                      <span className="block font-medium">{meta.label}</span>
                      <span className="block text-xs text-muted-foreground">{deadline ? formatDeadline(deadline) : "No deadline"}</span>
                    </span>
                    {!settings[meta.enabledKey] ? <Badge variant="muted">Off</Badge>
                      : isDeadlinePassed(deadline) ? <Badge variant="destructive">Closed</Badge>
                      : <Badge variant="success">Open</Badge>}
                  </li>
                );
              })}
            </ul>
          </Card>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Open requests" value={accessPending + editPending} tone={accessPending + editPending ? "danger" : "default"} hint={<Link href="/admin/requests" className="underline">Review</Link>} />
            <Stat label="Awaiting HoD" value={facultyPending} hint={<Link href="/analysis?status=pending" className="underline">Faculty responses</Link>} />
            <Stat label="Accounts" value={users} hint={<Link href="/admin/users" className="underline">Users</Link>} />
            <Stat label="Filed" value={submissions.filter((s) => !s._draft).length} hint="This semester" />
          </div>
        </div>
      </div>
    </>
  );
}
