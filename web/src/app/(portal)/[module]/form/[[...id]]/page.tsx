import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireFormModule } from "@/lib/access";
import { canEditSubmission, canViewSubmission, getSubmission, listFacultySubmissions } from "@/lib/data";
import { FREE_EDIT_LIMIT } from "@/lib/constants";
import { env } from "@/lib/env";
import { getFacultyRoster } from "@/lib/faculty-roster";
import { SubmissionWizard } from "@/components/submission-wizard";
import { semesterChoices } from "@/lib/semester";
import { getDepartmentNames } from "@/lib/departments";

export function generateStaticParams() {
  return [{ module: "readiness", id: [] }, { module: "closure", id: [] }];
}

export const metadata: Metadata = { title: "Submission" };

export default async function FormPage({ params, searchParams }: PageProps<"/[module]/form/[[...id]]">) {
  const { module: segment, id: idParts } = await params;
  const { module, user, settings, access } = await requireFormModule(segment);
  if (idParts && idParts.length > 1) notFound();
  const id = idParts?.[0];
  const stepParam = Number((await searchParams).step);

  let submission = null;
  if (id) {
    submission = await getSubmission(id);
    if (!submission || submission.form_type !== module || !canViewSubmission(user, submission)) notFound();
  } else if (user.isAdmin) {
    // Admins open departments' submissions to review them; they do not start their own.
    redirect(`/admin/submissions?module=${module}`);
  } else if (!access.canWrite) {
    // No new submissions after the deadline without late access.
    redirect(`/${module}`);
  }
  const faculty = submission ? await listFacultySubmissions(submission._id) : [];
  // The department's faculty, so the HoD can tick who gets the link.
  const directory = submission && !user.isAdmin
    ? (await getFacultyRoster(submission.identity.dept, submission.identity.semester)).map((f) => ({ email: f.email, name: f.name, filledBefore: f.filledBefore }))
    : [];

  const owns = submission ? canEditSubmission(user, submission) : true;
  let lockReason: "deadline" | "edit-limit" | null = null;
  if (submission && owns) {
    if (!access.canWrite) lockReason = "deadline";
    else if (
      !user.isAdmin &&
      !submission._draft &&
      submission.edit_count >= FREE_EDIT_LIMIT &&
      submission.edit_request?.status !== "approved"
    ) {
      lockReason = "edit-limit";
    }
  }

  return (
    <SubmissionWizard
      module={module}
      submission={submission}
      faculty={faculty}
      directory={directory}
      canEdit={owns && lockReason === null}
      lockReason={lockReason}
      isAdmin={user.isAdmin}
      semesterChoices={semesterChoices(settings.enabled_years, settings.enabled_semesters)}
      campuses={settings.campuses}
      departments={await getDepartmentNames()}
      defaults={{ name: user.name, email: user.contactEmail, department: user.department }}
      mailEnabled={env.mail !== null}
      initialStep={Number.isInteger(stepParam) ? stepParam - 1 : 0}
    />
  );
}
