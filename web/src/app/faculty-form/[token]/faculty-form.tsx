"use client";

import { useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, CopyCheck, FileText, History, Loader2, Plus, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { submitFacultyChecklist } from "@/app/actions/faculty";
import { ChecklistEditor, UploadButton } from "@/components/checklist";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { STATUS_OPTIONS, type ChecklistSection, type FormModuleKey } from "@/lib/constants";
import type { Attachment, Checklist } from "@/lib/types";
import type { Prefill, PrefillCourse } from "@/lib/faculty-prefill";
import { cn } from "@/lib/utils";

type Course = {
  key: number;
  courseName: string;
  courseCode: string;
  program: string;
  yearSem: string;
  noOfStudents: string;
  /** Every course has its own answers, so the status can differ between courses. */
  checklist: Checklist;
  attachments: Attachment[];
  remarks: string;
};

let nextKey = 1;
const blankCourse = (program = ""): Course => ({
  key: nextKey++,
  courseName: "",
  courseCode: "",
  program,
  yearSem: "",
  noOfStudents: "",
  checklist: {},
  attachments: [],
  remarks: "",
});

/** Keep only answers to items this checklist asks. */
function knownAnswers(checklist: Checklist | null, sections: ChecklistSection[]): Checklist {
  if (!checklist) return {};
  const ids = new Set(sections.flatMap((s) => s.items.map((i) => i.id)));
  return Object.fromEntries(Object.entries(checklist).filter(([id]) => ids.has(id)));
}

const toCourses = (courses: PrefillCourse[], sections: ChecklistSection[], program: string): Course[] =>
  courses.length
    ? courses.map((c) => ({ ...blankCourse(), ...c, program: c.program || program, checklist: knownAnswers(c.checklist, sections) }))
    : [blankCourse(program)];

const answeredCount = (course: Course, ids: string[]) => ids.filter((id) => course.checklist[id]?.status).length;

const CELL_STYLE: Record<string, string> = {
  Yes: "border-success/40 bg-success-soft text-success",
  No: "border-destructive/40 bg-destructive-soft text-destructive",
  "N/A": "border-border bg-muted text-muted-foreground",
};

export function FacultyForm({
  shareToken,
  module,
  sections,
  moduleLabel,
  account = null,
  current = null,
  previous = null,
  programmes = [],
  defaultProgramme = "",
}: {
  shareToken: string;
  module: FormModuleKey;
  sections: ChecklistSection[];
  moduleLabel: string;
  /** Signed in: name and email come from the account. */
  account?: { name: string; email: string } | null;
  /** What this person already sent for this link (they are editing it). */
  current?: Prefill | null;
  /** Their latest response to an earlier link, offered as a starting point. */
  previous?: Prefill | null;
  /** Programme names already used in the department, offered as suggestions. */
  programmes?: string[];
  /** The programme the HOD named on the submission, if any. */
  defaultProgramme?: string;
}) {
  const itemIds = sections.flatMap((s) => s.items.map((i) => i.id));
  const [name] = useState(account?.name ?? "");
  const [email] = useState(account?.email ?? "");
  const [courses, setCourses] = useState<Course[]>(() => (current ? toCourses(current.courses, sections, defaultProgramme) : [blankCourse(defaultProgramme)]));
  const [active, setActive] = useState(0);
  const [usedPrevious, setUsedPrevious] = useState(false);
  const [done, setDone] = useState(0);
  const [pending, startTransition] = useTransition();
  const isClosure = module === "closure";
  const course = courses[Math.min(active, courses.length - 1)];

  const updateCourse = (key: number, patch: Partial<Course>) =>
    setCourses((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const setAnswer = (key: number, id: string, status: string) =>
    setCourses((prev) =>
      prev.map((c) => (c.key === key ? { ...c, checklist: { ...c.checklist, [id]: { status, remark: c.checklist[id]?.remark ?? "" } } } : c)),
    );

  function addCourse() {
    if (courses.length >= 20) return void toast.error("A response can cover up to 20 courses.");
    setCourses((prev) => [...prev, blankCourse(defaultProgramme || prev[prev.length - 1]?.program || "")]);
    setActive(courses.length);
  }

  function removeCourse(key: number) {
    const index = courses.findIndex((c) => c.key === key);
    const target = courses[index];
    if (answeredCount(target, itemIds) > 0 && !window.confirm(`Remove ${target.courseCode || `course ${index + 1}`} and its answers?`)) return;
    setCourses((prev) => prev.filter((c) => c.key !== key));
    setActive((a) => Math.max(0, Math.min(a, courses.length - 2)));
  }

  function copyFrom(from: Course, to: Course) {
    updateCourse(to.key, { checklist: structuredClone(from.checklist) });
    toast.success(`Answers copied from ${from.courseCode || "the previous course"}. Change any that differ for this course.`);
  }

  function fillFromPrevious() {
    if (!previous) return;
    setCourses(toCourses(previous.courses, sections, defaultProgramme));
    setActive(0);
    setUsedPrevious(true);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const incomplete = courses.findIndex((c) => !c.courseName.trim() || !c.courseCode.trim() || !c.program.trim());
    if (incomplete >= 0) {
      setActive(incomplete);
      return void toast.error(`Course ${incomplete + 1}: enter the course name, code and programme.`);
    }
    const codes = courses.map((c) => c.courseCode.trim().toUpperCase());
    const duplicate = codes.find((c, i) => codes.indexOf(c) !== i);
    if (duplicate) return void toast.error(`${duplicate} is listed twice. Each course appears once.`);
    const unanswered = courses.reduce((n, c) => n + itemIds.length - answeredCount(c, itemIds), 0);
    if (unanswered > 0 && !window.confirm(`${unanswered} checklist answer(s) are still empty across your courses. Submit anyway?`)) return;

    startTransition(async () => {
      const result = await submitFacultyChecklist({
        shareToken,
        facultyName: name,
        facultyEmail: email,
        courses: courses.map(({ courseName, courseCode, program, yearSem, noOfStudents, checklist, attachments, remarks }) => ({
          courseName, courseCode, program, yearSem, noOfStudents, checklist, attachments, remarks,
        })),
      });
      if (!result.ok) return void toast.error(result.error);
      setDone(result.saved);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  if (done > 0) {
    return (
      <div className="mt-6 rounded-xl border bg-card p-10 text-center">
        <CheckCircle2 className="mx-auto size-12 text-success" />
        <h2 className="mt-4 text-xl font-semibold">Checklist submitted</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
          Thank you, {name}. Your {moduleLabel.toLowerCase()} checklist for {done} course{done > 1 ? "s" : ""} has been shared with your
          HOD for review. To change an answer, open the same link again; your answers are loaded.
        </p>
      </div>
    );
  }

  const programmeList = (
    <datalist id="programme-options">
      {programmes.map((p) => <option key={p} value={p} />)}
    </datalist>
  );

  return (
    <form onSubmit={submit} className="mt-6 flex flex-col gap-4" noValidate>
      {programmeList}
      {current ? (
        <div className="rounded-xl border border-success/30 bg-success-soft px-4 py-3 text-[13.5px] text-foreground">
          <strong className="text-success">Already submitted.</strong> Your {current.label} is loaded below. Submitting again replaces it and goes back to your HOD for review.
        </div>
      ) : previous ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
          <span className="text-[13.5px] text-foreground">
            {usedPrevious ? (
              <>Filled from your previous response, <strong>{previous.label}</strong>. Check each answer before you submit.</>
            ) : (
              <>Start from your previous response, <strong>{previous.label}</strong>{previous.courses.some((c) => c.checklist) ? "" : " (courses only; it was a different checklist)"}?</>
            )}
          </span>
          {!usedPrevious && (
            <Button type="button" variant="outline" size="sm" onClick={fillFromPrevious}>
              <History /> Fill from previous
            </Button>
          )}
        </div>
      ) : null}

      <Card>
        <CardContent className="grid gap-5 pt-5 sm:grid-cols-2">
          <Field label="Full name"><Input value={name} readOnly /></Field>
          <Field label="Email"><Input value={email} readOnly /></Field>
        </CardContent>
      </Card>

      {isClosure ? (
        <ClosureTable
          courses={courses}
          sections={sections}
          shareToken={shareToken}
          updateCourse={updateCourse}
          setAnswer={setAnswer}
          addCourse={addCourse}
          removeCourse={removeCourse}
        />
      ) : (
        <Card>
          <CardHeader className="gap-3">
            <div>
              <CardTitle>Your courses</CardTitle>
              <CardDescription>Fill a separate checklist for each course you teach. Answers can differ from course to course.</CardDescription>
            </div>
            <div role="tablist" aria-label="Courses" className="flex flex-wrap gap-1.5">
              {courses.map((c, index) => {
                const answered = answeredCount(c, itemIds);
                return (
                  <button
                    key={c.key}
                    type="button"
                    role="tab"
                    aria-selected={index === active}
                    onClick={() => setActive(index)}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] transition",
                      index === active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                    )}
                  >
                    <span className="font-semibold">{c.courseCode || `Course ${index + 1}`}</span>
                    <span className={cn("tabular-nums", index === active ? "text-primary-foreground/80" : "text-muted-foreground")}>
                      {answered === itemIds.length ? <CheckCircle2 className="size-3.5" aria-label="complete" /> : `${answered}/${itemIds.length}`}
                    </span>
                  </button>
                );
              })}
              <Button type="button" variant="secondary" size="sm" onClick={addCourse} disabled={courses.length >= 20}>
                <Plus /> Add course
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <fieldset className="rounded-lg border p-4">
              <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
                Course {active + 1} of {courses.length}
                {courses.length > 1 && (
                  <button type="button" aria-label={`Remove course ${active + 1}`} className="rounded p-1 text-muted-foreground hover:text-destructive" onClick={() => removeCourse(course.key)}>
                    <Trash2 className="size-4" />
                  </button>
                )}
              </legend>
              <CourseFields course={course} onChange={(patch) => updateCourse(course.key, patch)} />
            </fieldset>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-primary">Checklist for {course.courseCode || `course ${active + 1}`}</h3>
              {active > 0 && Object.keys(courses[active - 1].checklist).length > 0 && (
                <Button type="button" variant="outline" size="sm" onClick={() => copyFrom(courses[active - 1], course)}>
                  <CopyCheck /> Copy answers from {courses[active - 1].courseCode || `course ${active}`}
                </Button>
              )}
            </div>
            <ChecklistEditor
              key={course.key}
              sections={sections}
              value={course.checklist}
              onChange={(checklist) => updateCourse(course.key, { checklist })}
              shareToken={shareToken}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
              <Button type="button" variant="outline" disabled={active === 0} onClick={() => setActive(active - 1)}>
                <ArrowLeft /> Previous course
              </Button>
              {active < courses.length - 1 ? (
                <Button type="button" onClick={() => { setActive(active + 1); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                  Next course: {courses[active + 1].courseCode || `course ${active + 2}`} <ArrowRight />
                </Button>
              ) : (
                <Button type="button" variant="secondary" onClick={addCourse} disabled={courses.length >= 20}>
                  <Plus /> Next course (add another)
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="text-[13px] text-muted-foreground">
          {courses.length} course{courses.length === 1 ? "" : "s"} · each saved with its own answers
        </span>
        <Button type="submit" variant="accent" size="lg" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Send />}
          Submit {courses.length > 1 ? `all ${courses.length} courses` : "checklist"}
        </Button>
      </div>
    </form>
  );
}

function CourseFields({ course, onChange }: { course: Course; onChange: (patch: Partial<Course>) => void }) {
  return (
    <div className="grid gap-4 sm:grid-cols-6">
      <Field label="Course name" required className="sm:col-span-4">
        <Input required value={course.courseName} onChange={(e) => onChange({ courseName: e.target.value })} />
      </Field>
      <Field label="Course code" required className="sm:col-span-2">
        <Input required value={course.courseCode} onChange={(e) => onChange({ courseCode: e.target.value })} />
      </Field>
      <Field label="Programme" required hint="The programme this course is taught in, even if it belongs to another department." className="sm:col-span-6">
        <Input required list="programme-options" value={course.program} placeholder="e.g. B.Sc Physics" onChange={(e) => onChange({ program: e.target.value })} />
      </Field>
      <Field label="Year / Semester" className="sm:col-span-3">
        <Input value={course.yearSem} placeholder="e.g. II Year / Sem 3" onChange={(e) => onChange({ yearSem: e.target.value })} />
      </Field>
      <Field label="No. of students" className="sm:col-span-3">
        <Input inputMode="numeric" value={course.noOfStudents} onChange={(e) => onChange({ noOfStudents: e.target.value })} />
      </Field>
    </div>
  );
}

/** Closure: one row per course, one column per requirement, with documents attached to each course. */
function ClosureTable({
  courses,
  sections,
  shareToken,
  updateCourse,
  setAnswer,
  addCourse,
  removeCourse,
}: {
  courses: Course[];
  sections: ChecklistSection[];
  shareToken: string;
  updateCourse: (key: number, patch: Partial<Course>) => void;
  setAnswer: (key: number, id: string, status: string) => void;
  addCourse: () => void;
  removeCourse: (key: number) => void;
}) {
  const items = sections.flatMap((s) => s.items);
  const cellInput = "h-9 w-full min-w-0 rounded border border-input bg-card px-2 text-[13px] focus:border-link focus:outline-none";
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Your courses</CardTitle>
          <CardDescription>List every course you taught this semester. Each one gets its own row in the checklist below.</CardDescription>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">#</th>
                <th className="px-2 py-2 font-semibold">Course name *</th>
                <th className="px-2 py-2 font-semibold">Code *</th>
                <th className="px-2 py-2 font-semibold">Programme *</th>
                <th className="px-2 py-2 font-semibold">Year / Sem</th>
                <th className="px-2 py-2 font-semibold">Students</th>
                <th className="px-2 py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {courses.map((c, index) => (
                <tr key={c.key}>
                  <td className="px-3 py-2 text-muted-foreground tabular-nums">{index + 1}</td>
                  <td className="px-2 py-2"><input aria-label={`Course ${index + 1} name`} className={cellInput} value={c.courseName} onChange={(e) => updateCourse(c.key, { courseName: e.target.value })} /></td>
                  <td className="w-32 px-2 py-2"><input aria-label={`Course ${index + 1} code`} className={cellInput} value={c.courseCode} onChange={(e) => updateCourse(c.key, { courseCode: e.target.value })} /></td>
                  <td className="px-2 py-2"><input aria-label={`Course ${index + 1} programme`} list="programme-options" placeholder="e.g. B.Sc Physics" className={cellInput} value={c.program} onChange={(e) => updateCourse(c.key, { program: e.target.value })} /></td>
                  <td className="w-32 px-2 py-2"><input aria-label={`Course ${index + 1} year and semester`} className={cellInput} value={c.yearSem} onChange={(e) => updateCourse(c.key, { yearSem: e.target.value })} /></td>
                  <td className="w-24 px-2 py-2"><input aria-label={`Course ${index + 1} students`} inputMode="numeric" className={cellInput} value={c.noOfStudents} onChange={(e) => updateCourse(c.key, { noOfStudents: e.target.value })} /></td>
                  <td className="w-10 px-2 py-2">
                    {courses.length > 1 && (
                      <button type="button" aria-label={`Remove course ${index + 1}`} className="rounded p-1.5 text-muted-foreground hover:text-destructive" onClick={() => removeCourse(c.key)}>
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t p-3">
          <Button type="button" variant="secondary" size="sm" onClick={addCourse} disabled={courses.length >= 20}><Plus /> Add course</Button>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Closure checklist</CardTitle>
          <CardDescription>
            Each row is a course and each column a requirement. Choose Yes, No or N/A in every cell, then attach that course&apos;s documents in its row.
            Scroll sideways to see every requirement.
          </CardDescription>
        </CardHeader>
        <div className="overflow-x-auto border-t">
          <table className="border-separate border-spacing-0 text-[12.5px]">
            <thead>
              <tr>
                <th rowSpan={2} className="sticky left-0 z-20 min-w-44 border-b border-r bg-muted px-3 py-2 text-left text-xs font-semibold text-muted-foreground">Course</th>
                {sections.map((s) => (
                  <th key={s.title} colSpan={s.items.length} className="border-b border-r bg-secondary px-2 py-1.5 text-left text-[11.5px] font-bold text-primary">
                    {s.title.replace(/^Section\s+/, "")}
                  </th>
                ))}
                <th rowSpan={2} className="min-w-56 border-b border-r bg-muted px-2 py-2 text-left text-xs font-semibold text-muted-foreground">Remarks</th>
                <th rowSpan={2} className="min-w-56 border-b bg-muted px-2 py-2 text-left text-xs font-semibold text-muted-foreground">Documents for this course</th>
              </tr>
              <tr>
                {items.map((item) => (
                  <th key={item.id} scope="col" className="w-28 min-w-28 border-b border-r bg-muted px-2 py-2 align-top text-left font-normal">
                    <span className="block font-mono text-[11px] font-semibold text-primary">{item.id}</span>
                    <span className="block text-[11px] leading-snug text-muted-foreground">{item.text}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {courses.map((c, index) => {
                const label = c.courseCode || `Course ${index + 1}`;
                return (
                  <tr key={c.key} className="align-top">
                    <th scope="row" className="sticky left-0 z-10 border-b border-r bg-card px-3 py-2 text-left">
                      <span className="block font-semibold text-primary">{label}</span>
                      <span className="block max-w-40 truncate text-[11.5px] font-normal text-muted-foreground">{c.courseName || "Name not entered"}</span>
                      <button
                        type="button"
                        className="mt-1 text-[11.5px] font-semibold text-link hover:underline"
                        onClick={() => items.forEach((i) => { if (!c.checklist[i.id]?.status) setAnswer(c.key, i.id, "Yes"); })}
                      >
                        Mark empty cells Yes
                      </button>
                    </th>
                    {items.map((item) => {
                      const value = c.checklist[item.id]?.status ?? "";
                      return (
                        <td key={item.id} className="border-b border-r px-1.5 py-2">
                          <select
                            aria-label={`${label}: ${item.text}`}
                            value={value}
                            onChange={(e) => setAnswer(c.key, item.id, e.target.value)}
                            className={cn("h-8 w-full rounded border px-1 text-[12.5px] font-semibold", value ? CELL_STYLE[value] : "border-input bg-card text-muted-foreground")}
                          >
                            <option value="">—</option>
                            {STATUS_OPTIONS.map((o) => <option key={o}>{o}</option>)}
                          </select>
                        </td>
                      );
                    })}
                    <td className="border-b border-r px-2 py-2">
                      <Textarea aria-label={`${label} remarks`} rows={2} className="min-h-16 text-[12.5px]" placeholder="Anything the HOD should know" value={c.remarks} onChange={(e) => updateCourse(c.key, { remarks: e.target.value })} />
                    </td>
                    <td className="border-b px-2 py-2">
                      <ul className="mb-1.5 flex flex-col gap-1">
                        {c.attachments.map((a) => (
                          <li key={a.url} className="flex items-center gap-1.5 text-[12px]">
                            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                            <a href={a.url} target="_blank" rel="noreferrer" className="max-w-40 truncate text-link hover:underline">{a.name || "Document"}</a>
                            <button type="button" aria-label={`Remove ${a.name}`} className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                              onClick={() => updateCourse(c.key, { attachments: c.attachments.filter((x) => x.url !== a.url) })}>
                              <X className="size-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                      <UploadButton
                        shareToken={shareToken}
                        label={c.attachments.length ? "Attach another" : "Attach document"}
                        disabled={c.attachments.length >= 20}
                        onUploaded={(url, name) => updateCourse(c.key, { attachments: [...c.attachments, { url, name }] })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t px-4 py-2.5 text-[12px] text-muted-foreground">
          Documents: PDF, Word, Excel, PowerPoint, images or ZIP, up to 16 MB each, up to 20 per course.
        </p>
      </Card>
    </>
  );
}
