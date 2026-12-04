import type { Metadata } from "next";
import { getDepartmentNames } from "@/lib/departments";
import type { Document, Filter } from "mongodb";
import { requireDepartmentUser } from "@/lib/auth";
import { collections } from "@/lib/db";
import { normalizeFaculty } from "@/lib/data";

import { FacultyResponses } from "@/components/faculty-responses";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { ResponsesFilterBar } from "./filters";

export const metadata: Metadata = { title: "Faculty Responses" };

const PAGE_SIZE = 50;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every faculty checklist response the reader may see: a HOD sees their department's
 * (whoever sent them, including faculty from other departments teaching its programmes);
 * the Office of Academic Affairs sees all departments. Review and approve from here.
 */
export default async function FacultyResponsesPage({ searchParams }: PageProps<"/analysis">) {
  const user = await requireDepartmentUser();
  const params = await searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? String(params[key]).trim().slice(0, 200) : "");

  if (!user.isAdmin && !user.department) {
    return (
      <>
        <PageHeader title="Faculty Responses" />
        <Notice tone="warning" title="Your department is not set yet">Ask the Office of Academic Affairs to set it, then your department&apos;s responses appear here.</Notice>
      </>
    );
  }

  const DEPARTMENTS = await getDepartmentNames();
  const dept = user.isAdmin ? (DEPARTMENTS.includes(one("dept")) ? one("dept") : "") : user.department;
  const scope: Filter<Document> = dept ? { dept } : {};
  const filters = {
    q: one("q").slice(0, 100),
    dept: user.isAdmin ? dept : "",
    module: ["readiness", "closure"].includes(one("module")) ? one("module") : "",
    status: ["pending", "approved", "needs_changes"].includes(one("status")) ? one("status") : "",
    semester: one("semester"),
  };
  const page = Math.max(1, Math.min(10000, Number(one("page")) || 1));

  const where: Filter<Document> = { ...scope };
  if (filters.module) where.form_type = filters.module;
  if (filters.semester) where.semester = filters.semester;
  if (filters.q) {
    const pattern = { $regex: escapeRegex(filters.q), $options: "i" };
    where.$or = ["faculty_name", "faculty_email", "course_code", "course_name", "program"].map((f) => ({ [f]: pattern }));
  }
  const listWhere: Filter<Document> = { ...where };
  if (filters.status === "approved") listWhere.hod_review_status = { $in: ["approved", "reviewed"] };
  else if (filters.status) listWhere.hod_review_status = filters.status;

  const faculty = collections.facultySubmissions();
  const [docs, total, byStatus, semesters, facultyEmails] = await Promise.all([
    faculty.find(listWhere).sort({ timestamp: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray(),
    faculty.countDocuments(listWhere),
    faculty.aggregate<{ _id: string; n: number }>([{ $match: where }, { $group: { _id: "$hod_review_status", n: { $sum: 1 } } }]).toArray(),
    faculty.distinct("semester", scope),
    faculty.distinct("faculty_email", where),
  ]);
  const count = (...keys: string[]) => byStatus.filter((s) => keys.includes(String(s._id ?? "pending"))).reduce((n, s) => n + s.n, 0);
  const all = byStatus.reduce((n, s) => n + s.n, 0);
  const awaiting = count("pending", "", "null");
  const rows = docs.map(normalizeFaculty);

  return (
    <>
      <PageHeader
        title="Faculty Responses"
        description={
          user.isAdmin
            ? "Faculty checklist responses from every department: faculty, programme, department, course and review status."
            : `Faculty checklist responses for ${user.department}, including faculty from other departments who teach its programmes. Open one to approve it or send it back.`
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Responses" value={all} hint={`${facultyEmails.length} faculty members`} />
        <Stat label="Awaiting review" value={awaiting} tone={awaiting ? "warning" : "success"} />
        <Stat label="Approved" value={count("approved", "reviewed")} tone="success" />
        <Stat label="Needs changes" value={count("needs_changes")} tone={count("needs_changes") ? "danger" : "default"} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Responses</CardTitle>
          <CardDescription>One row per course. Open a row to read the answers and documents, then approve it or send it back with remarks.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ResponsesFilterBar
            initial={filters}
            departments={user.isAdmin ? DEPARTMENTS : []}
            semesters={semesters.map(String).filter(Boolean).sort().reverse()}
            total={total}
            page={page}
            pageSize={PAGE_SIZE}
            shown={rows.length}
          />
          <FacultyResponses responses={rows} canReview canDelete={user.isAdmin} showContext />
        </CardContent>
      </Card>
    </>
  );
}
