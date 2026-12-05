"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Copy, Download, Loader2, Mail, RefreshCw, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { requestEdit, saveSubmission } from "@/app/actions/submissions";
import { sendFacultyLink } from "@/app/actions/faculty";
import { ChecklistEditor, ChecklistReadOnly, RemarkText, UploadButton } from "@/components/checklist";
import { FacultyResponses } from "@/components/faculty-responses";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { CampusPicker } from "@/components/campus-picker";
import {
  HOD_CLOSURE_SECTIONS,
  HOD_SECTIONS,
  MID_SEM_ITEM_ID,
  FREE_EDIT_LIMIT,
  MODULES,
  splitCampus,
  type FormModuleKey as ModuleKey,
} from "@/lib/constants";
import type { Checklist, FacultyContact, FacultySubmission, Report, Submission } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";
import { acYearOf, semesterLabel } from "@/lib/semester";

type IdentityFields = {
  campus: string;
  dept: string;
  hodName: string;
  hodEmail: string;
  semester: string;
  acYear: string;
  subDate: string;
  hodDeadline: string;
  programme: string;
};

export type WizardProps = {
  module: ModuleKey;
  submission: Submission | null;
  faculty: FacultySubmission[];
  canEdit: boolean;
  /** Semesters this form offers, newest first, e.g. "Odd 2026-27" (worked out on the server). */
  semesterChoices: string[];
  /** Campus names from Settings. */
  campuses: string[];
  directory?: FacultyContact[];
  defaults: { name: string; email: string; department: string };
  mailEnabled: boolean;
  initialStep?: number;
  /** Department names the form offers (department master + built-in list). */
  departments: string[];
  /** Why the form is read-only, when the user owns it but may not change it right now. */
  lockReason?: "deadline" | "edit-limit" | null;
  isAdmin?: boolean;
};

function emptyReport(): Report {
  return Object.fromEntries(
    HOD_CLOSURE_SECTIONS.map((s) => [s.id, { title: s.title, text: "", link: "", file_url: "" }]),
  );
}

function today() {
  return new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in local time
}

export function SubmissionWizard(props: WizardProps) {
  const { module, submission, faculty, directory = [], canEdit, semesterChoices, campuses, departments, defaults, mailEnabled, initialStep = 0, lockReason = null, isAdmin = false } = props;
  const router = useRouter();
  const meta = MODULES[module];
  const steps = [
    "Details",
    module === "readiness" ? "HOD checklist" : "HOD report",
    "Faculty checklists",
    "Review & submit",
  ];

  const [step, setStep] = useState(Math.min(Math.max(initialStep, 0), 3));
  const [id, setId] = useState(submission?._id ?? "");
  const [shareToken, setShareToken] = useState(submission?.share_token ?? "");
  const [isDraft, setIsDraft] = useState(submission ? submission._draft : true);
  const [identity, setIdentity] = useState<IdentityFields>(() => ({
    campus: submission?.identity.campus ?? "",
    dept: submission?.identity.dept ?? defaults.department,
    hodName: submission?.identity.hodName ?? defaults.name,
    hodEmail: submission?.identity.hodEmail ?? defaults.email,
    semester: submission?.identity.semester ?? "",
    acYear: submission?.identity.acYear ?? "",
    subDate: submission?.identity.subDate ?? today(),
    hodDeadline: submission?.identity.hodDeadline ?? "",
    programme: submission?.identity.programme ?? "",
  }));
  const [checklist, setChecklist] = useState<Checklist>(submission?.hodChecklist ?? {});
  const [report, setReport] = useState<Report>(() => ({ ...emptyReport(), ...(submission?.hodReport ?? {}) }));
  const [dirty, setDirty] = useState(false);
  const [saving, startSaving] = useTransition();

  // Keep a stored value selectable even if the office has since stopped offering it.
  const semesterOptions = useMemo(
    () => (identity.semester && !semesterChoices.includes(identity.semester) ? [identity.semester, ...semesterChoices] : semesterChoices),
    [semesterChoices, identity.semester],
  );
  // A stored campus the list no longer has (e.g. "Bangalore") stays selectable; a typed
  // "Other" location is not added, so it does not appear in the location list.
  const storedCampus = submission?.identity.campus ?? "";
  const campusOptions = useMemo(
    () => (storedCampus && !campuses.some((c) => splitCampus(c).city === splitCampus(storedCampus).city) ? [storedCampus, ...campuses] : campuses),
    [campuses, storedCampus],
  );

  const setField = (key: keyof IdentityFields, value: string) => {
    // The academic year always follows from the semester, so the two can never disagree.
    setIdentity((prev) => (key === "semester" ? { ...prev, semester: value, acYear: acYearOf(value) || prev.acYear } : { ...prev, [key]: value }));
    setDirty(true);
  };

  const missingDetails = [
    (!splitCampus(identity.campus).city || /–\s*$/.test(identity.campus)) && "campus",
    !identity.dept && "department",
    !identity.hodName && "HOD name",
    !identity.hodEmail && "HOD email",
    !identity.semester && "semester",
  ].filter(Boolean) as string[];

  /**
   * Save to the server. Returns "saved", "failed", or "moved" when a brand-new
   * submission was created: the page then reloads at its permanent address
   * (opening on `landOn`), so the caller must not touch local state afterwards.
   */
  async function persist(draft: boolean, landOn: number): Promise<"saved" | "moved" | "failed"> {
    const result = await saveSubmission({
      id: id || undefined,
      form_type: module,
      draft,
      identity,
      hodChecklist: checklist,
      hodReport: report,
    });
    if (!result.ok) {
      toast.error(result.error);
      return "failed";
    }
    setDirty(false);
    if (!id && draft) {
      router.replace(`/${module}/form/${result.id}?step=${landOn + 1}`);
      return "moved";
    }
    setId(result.id);
    setShareToken(result.shareToken);
    return "saved";
  }

  function goTo(next: number) {
    if (next === step) return;
    // Moving on from Details needs the fields that identify the submission.
    if (canEdit && step === 0 && next > 0 && missingDetails.length > 0) {
      toast.error(`Please fill in: ${missingDetails.join(", ")}.`);
      return;
    }
    const move = () => {
      setStep(next);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    // Autosave when leaving a step with changes, or when the faculty link is needed.
    // A submitted form is only written by "resubmit", so it is never autosaved.
    if (canEdit && isDraft && (dirty || (next === 2 && !shareToken))) {
      startSaving(async () => {
        if ((await persist(true, next)) === "saved") move();
      });
    } else {
      move();
    }
  }

  function saveDraft() {
    startSaving(async () => {
      if ((await persist(true, step)) !== "failed") toast.success(isDraft ? "Draft saved." : "Changes saved.");
    });
  }

  function submitFinal() {
    if (missingDetails.length > 0) {
      setStep(0);
      toast.error(`Please fill in: ${missingDetails.join(", ")}.`);
      return;
    }
    if (module === "readiness" && !checklist[MID_SEM_ITEM_ID]?.status) {
      setStep(1);
      toast.error("Enter the Mid Sem Review Date (item 28) before submitting.");
      return;
    }
    startSaving(async () => {
      if ((await persist(false, step)) !== "failed") {
        setIsDraft(false);
        toast.success(`${meta.label} submitted.`);
        router.push(`/${module}`);
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href={`/${module}`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" />
            All {meta.short.toLowerCase()} submissions
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-primary">{meta.label}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            {identity.dept || "New submission"}
            {identity.semester && <span>· {identity.semester}</span>}
            {id ? (
              <Badge variant={isDraft ? "warning" : "success"}>{isDraft ? "Draft" : "Submitted"}</Badge>
            ) : (
              <Badge variant="muted">Not saved yet</Badge>
            )}
            {!canEdit && <Badge variant="muted">View only</Badge>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {id && (
            <Button variant="outline" asChild>
              <a href={`/api/export/${id}`}>
                <Download />
                Excel
              </a>
            </Button>
          )}
          {canEdit && isDraft && (
            <Button variant="outline" onClick={saveDraft} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />}
              Save draft
            </Button>
          )}
        </div>
      </div>

      {lockReason === "deadline" && (
        <Notice tone="danger" title="The deadline has passed">
          This submission is read-only. Request late access from the {meta.label} page to make changes.
        </Notice>
      )}
      {lockReason === "edit-limit" && submission && (
        <Notice
          tone="warning"
          title={`Edit limit reached (${FREE_EDIT_LIMIT} edits used)`}
          action={submission.edit_request?.status === "pending" ? undefined : <EditRequestDialog id={submission._id} />}
        >
          {submission.edit_request?.status === "pending"
            ? "Your edit request is waiting for approval by the Office of Academic Affairs."
            : "Further changes need approval from the Office of Academic Affairs."}
        </Notice>
      )}
      {canEdit && !isDraft && !isAdmin && submission && (
        <Notice tone="info" title="This form is already submitted">
          Changes are saved only when you choose &ldquo;Save and resubmit&rdquo; on the last step.{" "}
          {submission.edit_request?.status === "approved"
            ? "An admin has approved one more edit."
            : `Edits used: ${Math.min(submission.edit_count, FREE_EDIT_LIMIT)} of ${FREE_EDIT_LIMIT}.`}
        </Notice>
      )}

      <ol className="grid grid-cols-2 overflow-hidden rounded-md border bg-card sm:grid-cols-4">
        {steps.map((label, index) => (
          <li key={label} className="border-b border-r last:border-r-0 sm:border-b-0">
            <button
              type="button"
              onClick={() => goTo(index)}
              disabled={saving}
              aria-current={index === step ? "step" : undefined}
              className={cn(
                "flex w-full items-center gap-2.5 border-b-[3px] px-3 py-2.5 text-left text-[13px] font-medium transition-colors",
                index === step
                  ? "border-accent bg-secondary text-primary"
                  : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-sm text-[11px] font-semibold",
                  index === step ? "bg-primary text-primary-foreground" : index < step ? "bg-success-soft text-success" : "bg-muted",
                )}
              >
                {index < step ? <Check className="size-3" /> : index + 1}
              </span>
              <span className="truncate">{label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Department and semester</CardTitle>
            <CardDescription>These details appear on the faculty checklist and in every export.</CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset disabled={!canEdit} className="grid gap-5 sm:grid-cols-2">
              <Field label="Campus" required>
                <CampusPicker value={identity.campus} options={campusOptions} onChange={(v) => setField("campus", v)} />
              </Field>
              <Field label="Department" required>
                <Select value={identity.dept} disabled={!isAdmin && Boolean(defaults.department)} onChange={(e) => setField("dept", e.target.value)}>
                  <option value="">Select department</option>
                  {(identity.dept && !departments.includes(identity.dept) ? [identity.dept, ...departments] : departments).map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </Select>
              </Field>
              <Field label="HOD full name" required>
                <Input value={identity.hodName} placeholder="Dr. / Prof. full name" onChange={(e) => setField("hodName", e.target.value)} />
              </Field>
              <Field label="HOD email" required>
                <Input type="email" value={identity.hodEmail} placeholder="hod@jainuniversity.ac.in" onChange={(e) => setField("hodEmail", e.target.value)} />
              </Field>
              <Field
                label="Semester"
                required
                hint={identity.acYear ? `Academic year ${identity.acYear.replace("-", "–")} is filled in from the semester.` : "The academic year is filled in from the semester."}
              >
                <Select value={identity.semester} onChange={(e) => setField("semester", e.target.value)}>
                  <option value="">Select semester</option>
                  {semesterOptions.map((s) => (
                    <option key={s} value={s}>{semesterLabel(s)}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Programme" hint="Leave empty if this covers the whole department. Fill it to give one programme its own faculty link.">
                <Input value={identity.programme} placeholder="e.g. B.Sc Physics (optional)" onChange={(e) => setField("programme", e.target.value)} />
              </Field>
              <Field label="Submission date">
                <Input type="date" value={identity.subDate} onChange={(e) => setField("subDate", e.target.value)} />
              </Field>
              <Field label="Last day for faculty checklists" hint="Shown to faculty on their checklist form.">
                <Input type="date" value={identity.hodDeadline} onChange={(e) => setField("hodDeadline", e.target.value)} />
              </Field>
            </fieldset>
          </CardContent>
        </Card>
      )}

      {step === 1 && module === "readiness" && (
        <Card>
          <CardHeader>
            <CardTitle>HOD readiness checklist</CardTitle>
            <CardDescription>
              Answer each item. Add a note or attach evidence where it helps. Item 28 takes the mid-semester review date.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ChecklistEditor
              sections={HOD_SECTIONS}
              value={checklist}
              disabled={!canEdit}
              dateItemId={MID_SEM_ITEM_ID}
              onChange={(next) => {
                setChecklist(next);
                setDirty(true);
              }}
            />
          </CardContent>
        </Card>
      )}

      {step === 1 && module === "closure" && (
        <div className="flex flex-col gap-4">
          {HOD_CLOSURE_SECTIONS.map((section) => {
            const answer = report[section.id];
            const update = (patch: Partial<Report[string]>) => {
              setReport((prev) => ({ ...prev, [section.id]: { ...prev[section.id], ...patch } }));
              setDirty(true);
            };
            return (
              <Card key={section.id}>
                <CardHeader>
                  <CardTitle className="flex gap-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-primary text-[11px] text-primary-foreground">
                      {section.id}
                    </span>
                    {section.title}
                  </CardTitle>
                  <CardDescription className="pl-[30px]">{section.hint}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <Textarea
                    aria-label={section.title}
                    placeholder="Write your narrative here"
                    rows={4}
                    disabled={!canEdit}
                    value={answer.text}
                    onChange={(e) => update({ text: e.target.value })}
                  />
                  <div className="flex gap-2">
                    <Input
                      aria-label={`Link for ${section.title}`}
                      placeholder="Supporting link (optional)"
                      disabled={!canEdit}
                      value={answer.link}
                      onChange={(e) => update({ link: e.target.value })}
                    />
                    <UploadButton disabled={!canEdit} onUploaded={(url) => update({ file_url: url })} />
                  </div>
                  {answer.file_url && (
                    <p className="flex items-center gap-3 text-sm">
                      <a href={answer.file_url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
                        View attached file
                      </a>
                      {canEdit && (
                        <button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={() => update({ file_url: "" })}>
                          Remove
                        </button>
                      )}
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {step === 2 && (
        <FacultyStep
          submissionId={id}
          shareToken={shareToken}
          faculty={faculty}
          directory={directory}
          linkSent={submission?.link_sent ?? []}
          canEdit={canEdit}
          mailEnabled={mailEnabled}
          module={module}
        />
      )}

      {step === 3 && (
        <ReviewStep module={module} identity={identity} checklist={checklist} report={report} facultyCount={faculty.length} />
      )}

      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" onClick={() => goTo(step - 1)} disabled={step === 0 || saving}>
          <ArrowLeft />
          Back
        </Button>
        {step < steps.length - 1 ? (
          <Button onClick={() => goTo(step + 1)} disabled={saving}>
            {saving && <Loader2 className="animate-spin" />}
            Next: {steps[step + 1]}
            <ArrowRight />
          </Button>
        ) : (
          canEdit && (
            <Button variant="accent" size="lg" onClick={submitFinal} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : <Send />}
              {isDraft ? `Submit ${meta.short.toLowerCase()}` : "Save and resubmit"}
            </Button>
          )
        )}
      </div>
    </div>
  );
}

function FacultyStep({
  submissionId,
  shareToken,
  faculty,
  directory,
  linkSent,
  canEdit,
  mailEnabled,
  module,
}: {
  submissionId: string;
  shareToken: string;
  faculty: FacultySubmission[];
  directory: FacultyContact[];
  linkSent: { email: string; at: string }[];
  canEdit: boolean;
  mailEnabled: boolean;
  module: ModuleKey;
}) {
  const router = useRouter();
  const [emails, setEmails] = useState("");
  const [sending, startSending] = useTransition();
  const [refreshing, startRefresh] = useTransition();
  const link = shareToken && typeof window !== "undefined" ? `${window.location.origin}/faculty-form/${shareToken}` : "";
  const pendingCount = faculty.filter((f) => f.hod_review_status === "pending").length;
  const answered = new Set(faculty.map((f) => f.faculty_email.toLowerCase()));
  const [sentAt, setSentAt] = useState(() => new Map(linkSent.map((x) => [x.email, x.at])));
  // Ticked to start with: everyone who has not answered this link and has not been sent it yet.
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(directory.filter((d) => !answered.has(d.email) && !sentAt.has(d.email)).map((d) => d.email)),
  );
  const toggle = (email: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copied.");
    } catch {
      toast.error("Could not copy. Select the link and copy it manually.");
    }
  }

  function send() {
    const typed = emails
      .split(/[\s,;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const names = new Map(directory.map((d) => [d.email, d.name]));
    const recipients = [...new Set([...picked, ...typed])].map((email) => ({ name: names.get(email) ?? "", email }));
    if (recipients.length === 0) return void toast.error("Tick faculty in the list or type an email address.");
    startSending(async () => {
      const result = await sendFacultyLink(submissionId, recipients);
      if (!result.ok) return void toast.error(result.error);
      if (result.sent.length > 0) {
        toast.success(`Link emailed to ${result.sent.length} faculty.`);
        const now = new Date().toISOString();
        setSentAt((prev) => new Map([...prev, ...result.sent.map((e) => [e, now] as [string, string])]));
        setPicked(new Set());
      }
      if (result.failed.length > 0) toast.error(`Could not send to: ${result.failed.join(", ")}`);
      if (result.failed.length === 0) setEmails("");
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Faculty checklist link</CardTitle>
          <CardDescription>
            Tick your faculty below and email them the link, or copy it. The first time, each faculty member registers with
            their name, any email and a new password; then they fill the {module === "closure" ? "closure" : "readiness"} checklist for their courses.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex gap-2">
            <Input readOnly aria-label="Faculty checklist link" value={link} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
            <Button variant="outline" onClick={copy} disabled={!link}>
              <Copy />
              Copy
            </Button>
          </div>
          {canEdit && mailEnabled && (
            <div className="flex flex-col gap-3 border-t pt-4">
              {directory.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">Your faculty ({directory.length})</span>
                    <span className="flex gap-1">
                      <Button type="button" variant="ghost" size="sm"
                        onClick={() => setPicked(new Set(directory.filter((d) => !answered.has(d.email)).map((d) => d.email)))}>
                        Select all not answered
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Clear</Button>
                    </span>
                  </div>
                  <ul className="max-h-72 divide-y overflow-y-auto rounded-md border" aria-label="Faculty to send the link to">
                    {directory.map((d) => (
                      <li key={d.email}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-secondary/60">
                          <input type="checkbox" className="size-4 accent-primary" checked={picked.has(d.email)} onChange={() => toggle(d.email)} aria-label={`Send to ${d.name}`} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{d.name}</span>
                            <span className="block truncate text-[12px] text-muted-foreground">{d.email}</span>
                          </span>
                          {answered.has(d.email) ? (
                            <Badge variant="success">Answered</Badge>
                          ) : sentAt.has(d.email) ? (
                            <Badge variant="muted">Sent {formatDate(sentAt.get(d.email) ?? "")}</Badge>
                          ) : d.filledBefore ? (
                            <Badge variant="outline">Filled before</Badge>
                          ) : null}
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <label htmlFor="faculty-emails" className="text-sm font-medium">
                {directory.length > 0 ? "Other faculty (new to the portal)" : "Email the link"}
              </label>
              <Textarea
                id="faculty-emails"
                rows={2}
                className="min-h-10"
                placeholder="Email addresses, separated by commas or new lines"
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={send} disabled={sending}>
                  {sending ? <Loader2 className="animate-spin" /> : <Mail />}
                  {picked.size > 0 ? `Email link to ${picked.size} selected${emails.trim() ? " + typed" : ""}` : "Email link"}
                </Button>
                <span className="text-[12.5px] text-muted-foreground">Each one gets an email saying you have sent them the checklist link.</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <CardTitle>Faculty responses ({faculty.length})</CardTitle>
            <CardDescription>
              {pendingCount > 0 ? `${pendingCount} awaiting your review. ` : ""}Open a response to see the checklist and record your review.
            </CardDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={() => startRefresh(() => router.refresh())} disabled={refreshing}>
            <RefreshCw className={cn(refreshing && "animate-spin")} />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          <FacultyResponses responses={faculty} canReview canDelete={canEdit} />
        </CardContent>
      </Card>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value || "—"}</dd>
    </div>
  );
}

function ReviewStep({
  module,
  identity,
  checklist,
  report,
  facultyCount,
}: {
  module: ModuleKey;
  identity: IdentityFields;
  checklist: Checklist;
  report: Report;
  facultyCount: number;
}) {
  const scored = HOD_SECTIONS.flatMap((s) => s.items).filter((i) => i.id !== MID_SEM_ITEM_ID);
  const status = (itemId: string) => checklist[itemId]?.status ?? "";
  const yes = scored.filter((i) => status(i.id) === "Yes").length;
  const no = scored.filter((i) => status(i.id) === "No");
  const na = scored.filter((i) => status(i.id) === "N/A").length;
  const blank = scored.length - yes - no.length - na;
  const unfilled = HOD_CLOSURE_SECTIONS.filter((s) => !report[s.id]?.text.trim());

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-4">
            <SummaryRow label="Campus" value={identity.campus} />
            <SummaryRow label="Department" value={identity.dept} />
            <SummaryRow label="HOD" value={identity.hodName} />
            <SummaryRow label="HOD email" value={identity.hodEmail} />
            <SummaryRow label="Semester" value={semesterLabel(identity.semester)} />
            <SummaryRow label="Programme" value={identity.programme || "Whole department"} />
            <SummaryRow label="Faculty deadline" value={identity.hodDeadline} />
            <SummaryRow label="Faculty responses" value={String(facultyCount)} />
          </dl>
        </CardContent>
      </Card>

      {module === "readiness" ? (
        <Card>
          <CardHeader>
            <CardTitle>HOD checklist summary</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: "Yes", value: yes, tone: "text-success" },
                { label: "No", value: no.length, tone: no.length ? "text-destructive" : "" },
                { label: "N/A", value: na, tone: "" },
                { label: "Not answered", value: blank, tone: blank ? "text-warning" : "" },
              ].map((stat) => (
                <div key={stat.label} className="rounded border bg-muted/40 px-3 py-2">
                  <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                  <dd className={cn("text-xl font-semibold tabular-nums", stat.tone)}>{stat.value}</dd>
                </div>
              ))}
              <div className="col-span-2 rounded border bg-muted/40 px-3 py-2 sm:col-span-1">
                <dt className="text-xs text-muted-foreground">Mid Sem Review</dt>
                <dd className="text-sm font-semibold leading-8">{status(MID_SEM_ITEM_ID) || "Not set"}</dd>
              </div>
            </dl>
            {no.length > 0 && (
              <div className="rounded border border-destructive/20 bg-destructive-soft p-3">
                <p className="text-sm font-semibold text-destructive">
                  {no.length} item{no.length > 1 ? "s" : ""} marked No
                </p>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {no.map((item) => (
                    <li key={item.id}>
                      {item.id}. {item.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {blank > 0 && (
              <p className="rounded border border-accent/40 bg-warning-soft p-3 text-sm text-warning">
                {blank} item{blank > 1 ? "s are" : " is"} not answered. You can still submit, and edit later.
              </p>
            )}
            <ChecklistReadOnly sections={HOD_SECTIONS} value={checklist} />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>HOD closure report</CardTitle>
            <CardDescription>
              {HOD_CLOSURE_SECTIONS.length - unfilled.length} of {HOD_CLOSURE_SECTIONS.length} sections filled.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {unfilled.length > 0 && (
              <p className="rounded border border-accent/40 bg-warning-soft p-3 text-sm text-warning">
                Not filled yet: {unfilled.map((s) => s.id).join(", ")}. You can still submit, and edit later.
              </p>
            )}
            <ul className="divide-y">
              {HOD_CLOSURE_SECTIONS.map((section) => {
                const answer = report[section.id];
                return (
                  <li key={section.id} className="flex flex-col gap-1 py-3">
                    <p className="text-sm font-semibold">
                      {section.id}. {section.title}
                    </p>
                    <p className="whitespace-pre-wrap text-sm text-muted-foreground">{answer?.text || "—"}</p>
                    {answer?.link && <RemarkText text={answer.link} />}
                    {answer?.file_url && <RemarkText text={answer.file_url} />}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function EditRequestDialog({ id }: { id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">Request edit approval</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request edit approval</DialogTitle>
          <DialogDescription>Say what you need to change. An admin will review the request.</DialogDescription>
        </DialogHeader>
        <Textarea aria-label="What needs to change" rows={4} placeholder="What needs to change, and why" value={comment} onChange={(e) => setComment(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await requestEdit(id, comment);
                if (!result.ok) return void toast.error(result.error);
                toast.success("Edit request sent.");
                setOpen(false);
                router.refresh();
              })
            }
          >
            {pending && <Loader2 className="animate-spin" />}
            Send request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** HOD: create faculty logins for the department, so faculty can upload documents and see their checklists. */
