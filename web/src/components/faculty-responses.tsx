"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, FileText, Loader2, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { deleteFaculty, reviewFaculty } from "@/app/actions/faculty";
import { ChecklistReadOnly } from "@/components/checklist";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { facultySectionsFor, MODULES } from "@/lib/constants";
import { semesterLabel } from "@/lib/semester";
import type { FacultySubmission } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const STATUS_LABEL: Record<string, string> = {
  pending: "Awaiting review",
  reviewed: "Approved",
  approved: "Approved",
  needs_changes: "Needs changes",
};

export function reviewBadge(status: string) {
  const variant = status === "pending" ? "warning" : status === "needs_changes" ? "destructive" : "success";
  return <Badge variant={variant}>{STATUS_LABEL[status] ?? status}</Badge>;
}

function ResponseCard({
  response,
  canReview,
  canDelete,
  showContext,
}: {
  response: FacultySubmission;
  canReview: boolean;
  canDelete: boolean;
  showContext: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [remarks, setRemarks] = useState(response.hod_remarks);
  const [pending, startTransition] = useTransition();
  const [acting, setActing] = useState<"" | "approved" | "needs_changes" | "delete">("");

  const answers = Object.values(response.checklist);
  const yes = answers.filter((a) => a.status === "Yes").length;
  const no = answers.filter((a) => a.status === "No").length;
  const decided = response.hod_review_status !== "pending";

  function decide(status: "approved" | "needs_changes") {
    setActing(status);
    startTransition(async () => {
      const result = await reviewFaculty(response._id, status, remarks);
      setActing("");
      if (!result.ok) return void toast.error(result.error);
      toast.success(status === "approved" ? "Approved. The faculty member has been told." : "Sent back for changes. The faculty member has been told.");
      router.refresh();
    });
  }

  function remove() {
    if (!window.confirm(`Delete the response from ${response.faculty_name} for ${response.course_name}? This cannot be undone.`)) return;
    setActing("delete");
    startTransition(async () => {
      const result = await deleteFaculty(response._id);
      setActing("");
      if (!result.ok) return void toast.error(result.error);
      toast.success("Response deleted.");
      router.refresh();
    });
  }

  return (
    <li className="rounded border bg-card">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-4 px-3 py-2.5 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {response.faculty_name}
            <span className="font-normal text-muted-foreground"> · {response.course_code} {response.course_name}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {[
              response.program || "Programme not given",
              showContext && response.dept,
              showContext && MODULES[response.form_type].short,
              showContext && response.semester,
              formatDateTime(response.timestamp),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
          {yes} Yes{no > 0 && <span className="font-medium text-destructive"> · {no} No</span>}
          {response.attachments.length > 0 && <> · {response.attachments.length} doc{response.attachments.length === 1 ? "" : "s"}</>}
        </span>
        {reviewBadge(response.hod_review_status)}
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="flex flex-col gap-6 border-t p-4">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">Email</dt><dd className="break-all">{response.faculty_email || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Programme</dt><dd>{response.program || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Department (link)</dt><dd>{response.dept || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Faculty&apos;s own department</dt><dd>{response.faculty_dept || response.dept || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Semester</dt><dd>{semesterLabel(response.semester) || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Year / Sem · Students</dt><dd>{[response.year_sem, response.no_of_students && `${response.no_of_students} students`].filter(Boolean).join(" · ") || "—"}</dd></div>
          </dl>

          <ChecklistReadOnly sections={facultySectionsFor(response.form_type)} value={response.checklist} />

          {(response.course_remarks || response.attachments.length > 0) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {response.course_remarks && (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">Faculty remarks on this course</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{response.course_remarks}</p>
                </div>
              )}
              {response.attachments.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">Documents for this course</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {response.attachments.map((a) => (
                      <li key={a.url} className="flex items-center gap-1.5 text-sm">
                        <FileText className="size-4 text-muted-foreground" />
                        <a href={a.url} target="_blank" rel="noreferrer" className="text-link hover:underline">{a.name || "Document"}</a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {canReview ? (
            <div className="flex flex-col gap-3 rounded border bg-muted/40 p-3">
              <p className="text-sm font-semibold">
                HOD review
                {decided && response.reviewed_at && (
                  <span className="ml-2 font-normal text-muted-foreground">
                    {STATUS_LABEL[response.hod_review_status]} {response.reviewed_by ? `by ${response.reviewed_by}` : ""} on {formatDateTime(response.reviewed_at)}
                  </span>
                )}
              </p>
              <Textarea
                aria-label="Remarks for the faculty member"
                placeholder="Remarks for the faculty member (needed when sending back for changes)"
                rows={2}
                value={remarks}
                onChange={(event) => setRemarks(event.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {canDelete ? (
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={remove} disabled={pending}>
                    {acting === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />}
                    Delete response
                  </Button>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => decide("needs_changes")} disabled={pending}>
                    {acting === "needs_changes" ? <Loader2 className="animate-spin" /> : <Undo2 />}
                    Needs changes
                  </Button>
                  <Button size="sm" onClick={() => decide("approved")} disabled={pending}>
                    {acting === "approved" ? <Loader2 className="animate-spin" /> : <Check />}
                    Approve
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            response.hod_remarks && (
              <p className="rounded border bg-muted/40 p-3 text-sm">
                <span className="font-semibold">HOD remarks: </span>
                {response.hod_remarks}
              </p>
            )
          )}
        </div>
      )}
    </li>
  );
}

export function FacultyResponses({
  responses,
  canReview,
  canDelete,
  showContext = false,
}: {
  responses: FacultySubmission[];
  canReview: boolean;
  canDelete: boolean;
  /** Show department, module and semester on each row (the dashboard mixes them). */
  showContext?: boolean;
}) {
  if (responses.length === 0) {
    return (
      <p className="rounded border border-dashed p-8 text-center text-sm text-muted-foreground">
        No faculty responses yet. They appear here as soon as faculty submit through your link.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {responses.map((response) => (
        <ResponseCard key={response._id} response={response} canReview={canReview} canDelete={canDelete} showContext={showContext} />
      ))}
    </ul>
  );
}
