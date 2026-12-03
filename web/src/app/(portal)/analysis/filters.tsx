"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { semesterLabel } from "@/lib/semester";

export type ResponseFilters = { q: string; dept: string; module: string; status: string; semester: string };

/** Filters for the faculty responses dashboard; every change reloads the list from the server. */
export function ResponsesFilterBar({
  initial,
  departments,
  semesters,
  total,
  page,
  pageSize,
  shown,
}: {
  initial: ResponseFilters;
  departments: string[];
  semesters: string[];
  total: number;
  page: number;
  pageSize: number;
  shown: number;
}) {
  const router = useRouter();
  const [query, setQuery] = useState(initial.q);
  const [busy, start] = useTransition();
  const pages = Math.max(1, Math.ceil(total / pageSize));

  function go(next: Partial<ResponseFilters & { page: number }>) {
    const values = { ...initial, q: query, ...next };
    const params = new URLSearchParams();
    for (const key of ["q", "dept", "module", "status", "semester"] as const) if (values[key]) params.set(key, String(values[key]).trim());
    if (next.page && next.page > 1) params.set("page", String(next.page));
    start(() => router.replace(`/analysis${params.size ? `?${params}` : ""}`));
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex min-w-56 flex-1" onSubmit={(e) => { e.preventDefault(); go({ q: query, page: 1 }); }}>
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input aria-label="Search responses" placeholder="Search faculty, course, code or programme, then press Enter" className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </form>
        {departments.length > 0 && (
          <Select aria-label="Department" className="w-auto max-w-64" value={initial.dept} onChange={(e) => go({ dept: e.target.value, page: 1 })}>
            <option value="">All departments</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </Select>
        )}
        <Select aria-label="Module" className="w-auto" value={initial.module} onChange={(e) => go({ module: e.target.value, page: 1 })}>
          <option value="">Readiness and closure</option>
          <option value="readiness">Semester Readiness</option>
          <option value="closure">Semester Closure</option>
        </Select>
        <Select aria-label="Semester" className="w-auto max-w-72" value={initial.semester} onChange={(e) => go({ semester: e.target.value, page: 1 })}>
          <option value="">All semesters</option>
          {semesters.map((s) => <option key={s} value={s}>{semesterLabel(s)}</option>)}
        </Select>
        <Select aria-label="Review status" className="w-auto" value={initial.status} onChange={(e) => go({ status: e.target.value, page: 1 })}>
          <option value="">Any status</option>
          <option value="pending">Awaiting review</option>
          <option value="approved">Approved</option>
          <option value="needs_changes">Needs changes</option>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {total === 0 ? "No responses match" : `${(page - 1) * pageSize + 1}–${(page - 1) * pageSize + shown} of ${total.toLocaleString("en-IN")} responses`}
        </span>
        {pages > 1 && (
          <span className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1 || busy} onClick={() => go({ page: page - 1 })}>Previous</Button>
            Page {page} of {pages.toLocaleString("en-IN")}
            <Button variant="outline" size="sm" disabled={page >= pages || busy} onClick={() => go({ page: page + 1 })}>Next</Button>
          </span>
        )}
      </div>
    </div>
  );
}
