import { collections } from "@/lib/db";
import { MODULES, facultySectionsFor } from "@/lib/constants";
import { semesterLabel } from "@/lib/semester";
import type { Prefill } from "@/lib/faculty-prefill";
import type { Submission } from "@/lib/types";
import { FacultyForm } from "./faculty-form";

/** The checklist for one share link: who it is for, and the form. Used signed in and signed out. */
export async function FacultyChecklistView({
  parent,
  token,
  account,
  prefills,
}: {
  parent: Submission;
  token: string;
  account: { name: string; email: string } | null;
  prefills: { current: Prefill | null; previous: Prefill | null };
}) {
  const meta = MODULES[parent.form_type];
  const context = [
    ["Department", parent.identity.dept],
    ["Programme", parent.identity.programme],
    ["Campus", parent.identity.campus],
    ["Semester", semesterLabel(parent.identity.semester)],
    ["HOD", parent.identity.hodName],
    ["Submit by", parent.identity.hodDeadline],
  ].filter(([, value]) => value);
  // Programme names already used in this department, offered as suggestions (typing a new one is fine).
  const [fromDocs, fromFaculty] = await Promise.all([
    collections.documents().distinct("programme", { dept: parent.identity.dept }),
    collections.facultySubmissions().distinct("program", { dept: parent.identity.dept }),
  ]);
  const programmes = [...new Set([parent.identity.programme, ...fromDocs, ...fromFaculty].map((p) => String(p ?? "").trim()).filter(Boolean))].sort().slice(0, 200);

  return (
    <>
      <h1 className="text-2xl font-semibold text-primary">Faculty {meta.short} Checklist</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {parent.form_type === "closure"
          ? "List your courses, then fill one row per course and attach each course's documents. Your HOD reviews it after you submit."
          : "Fill a separate checklist for each course you teach. Your HOD reviews it after you submit."}
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl bg-hero p-5 text-hero-foreground sm:grid-cols-3 dark:border dark:border-border">
        {context.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-white/60">{label}</dt>
            <dd className="text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <FacultyForm
        shareToken={token}
        module={parent.form_type}
        sections={facultySectionsFor(parent.form_type)}
        programmes={programmes}
        defaultProgramme={parent.identity.programme}
        moduleLabel={meta.label}
        account={account}
        current={prefills.current}
        previous={prefills.previous}
      />
    </>
  );
}
