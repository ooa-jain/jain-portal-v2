import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { collections } from "@/lib/db";
import { listFormSubmissions } from "@/lib/data";
import { getDepartment, listActivity } from "@/lib/departments";
import { MODULES } from "@/lib/constants";
import { semesterLabel } from "@/lib/semester";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyRow, PageHeader, Stat } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Department record" };

/** One department: its details, login, submissions, faculty responses and recent sign-ins. */
export default async function DepartmentRecordPage({ params }: PageProps<"/admin/departments/[key]">) {
  await requireAdmin();
  const dept = await getDepartment(decodeURIComponent((await params).key));
  if (!dept) notFound();

  const [submissions, facultyTotal, facultyPending, documents, activity] = await Promise.all([
    listFormSubmissions({ "identity.dept": dept.name }),
    collections.facultySubmissions().countDocuments({ dept: dept.name }),
    collections.facultySubmissions().countDocuments({ dept: dept.name, hod_review_status: "pending" }),
    collections.documents().countDocuments({ dept: dept.name }),
    listActivity(15, 0, { who: dept.key }),
  ]);

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-[12px] text-muted-foreground">
        <Link href="/admin" className="hover:underline">Dashboard</Link> › <Link href="/admin/departments" className="hover:underline">Departments</Link> › {dept.username}
      </nav>
      <PageHeader
        title={dept.name}
        description={[dept.school, dept.campus].filter(Boolean).join(" · ")}
        actions={<Button variant="outline" asChild><Link href={`/admin/submissions?q=${encodeURIComponent(dept.name)}`}>All submissions</Link></Button>}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Readiness" value={submissions.filter((s) => s.form_type === "readiness" && !s._draft).length} hint="Submitted" tone="success" />
        <Stat label="Closure" value={submissions.filter((s) => s.form_type === "closure" && !s._draft).length} hint="Submitted" tone="success" />
        <Stat label="Faculty responses" value={facultyTotal} hint={`${facultyPending} awaiting HoD review`} tone={facultyPending ? "warning" : "default"} />
        <Stat label="Documents" value={documents} hint="In the library" />
      </div>

      <Card>
        <CardHeader><CardTitle>Login</CardTitle></CardHeader>
        <dl className="grid gap-x-6 gap-y-3 px-6 pb-6 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Username</dt><dd className="font-mono">{dept.username}</dd></div>
          <div><dt className="text-xs text-muted-foreground">HoD</dt><dd>{dept.hodName || "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">HoD email (mail goes here)</dt><dd className="break-all">{dept.hodEmail || "— not given, no mail is sent"}</dd></div>
          <div>
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd>{!dept.active ? <Badge variant="muted">Login off</Badge> : dept.signedInAt ? <Badge variant="success">Signed in</Badge> : <Badge variant="warning">Not signed in yet</Badge>}</dd>
          </div>
          <div><dt className="text-xs text-muted-foreground">First sign-in</dt><dd>{dept.signedInAt ? formatDateTime(dept.signedInAt) : "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Last sign-in</dt><dd>{dept.lastLogin ? formatDateTime(dept.lastLogin) : "—"}</dd></div>
        </dl>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader><CardTitle>Submissions</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>Module</TH><TH>Semester</TH><TH>Status</TH><TH>Faculty</TH><TH>Updated</TH><TH /></tr></THead>
          <TBody>
            {submissions.length === 0 ? (
              <EmptyRow colSpan={6}>Nothing filed yet.</EmptyRow>
            ) : (
              submissions.map((s) => (
                <TR key={s._id}>
                  <TD className="font-medium">{MODULES[s.form_type].label}</TD>
                  <TD className="text-[13px]">{semesterLabel(s.identity.semester) || "—"}</TD>
                  <TD><Badge variant={s._draft ? "warning" : "success"}>{s._draft ? "Draft" : "Submitted"}</Badge></TD>
                  <TD className="tabular-nums">{s.faculty_submission_count ?? 0}</TD>
                  <TD className="text-[13px]">{formatDateTime(s.timestamp)}</TD>
                  <TD className="text-right"><Button variant="outline" size="sm" asChild><Link href={`/${s.form_type}/form/${s._id}`}>Open</Link></Button></TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader><CardTitle>Recent sign-ins</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>When</TH><TH>Action</TH></tr></THead>
          <TBody>
            {activity.length === 0 ? <EmptyRow colSpan={2}>No sign-ins yet.</EmptyRow> : activity.map((a) => (
              <TR key={a.id}><TD className="font-mono text-[12.5px]">{formatDateTime(a.at)}</TD><TD><Badge variant={a.action === "login.failed" ? "destructive" : "muted"}>{a.action}</Badge></TD></TR>
            ))}
          </TBody>
        </Table>
      </Card>
    </>
  );
}
