"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Download, Eye, EyeOff, KeyRound, Loader2, Pencil, Plus, Power, Upload } from "lucide-react";
import { toast } from "sonner";
import { importDepartments, resetDepartmentPassword, saveDepartmentRecord, setDepartmentActive, type ImportResult } from "@/app/actions/departments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyRow } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { Department } from "@/lib/departments";
import { cn, formatDateTime } from "@/lib/utils";

async function copy(text: string, what = "Password") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied.`);
  } catch {
    toast.error("Copy it by hand.");
  }
}

/** Shows a new password with a copy button. */
function PasswordReveal({ username, password, onClose }: { username: string; password: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New password for {username}</DialogTitle>
          <DialogDescription>It also stays in the Password column and the credential sheet until the department signs in.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted p-3">
          <code className="flex-1 font-mono text-[18px] font-semibold tracking-wide text-primary">{password}</code>
          <Button variant="outline" size="sm" onClick={() => copy(password)}><Copy />Copy</Button>
        </div>
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Import ──────────────────────────────────────────────────────────

function ImportDialog({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ImportResult | null>(null);

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setResult(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import departments from Excel</DialogTitle>
          <DialogDescription>
            Columns: Department, School, City, Username, Password (HoD Name and HoD Email are optional; without them the portal keeps what it has). Each row becomes a department login.
            Kochi departments get their own name (e.g. &quot;Department of Commerce – Kochi&quot;) so their data stays separate.
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              <strong>{result.created}</strong> new, <strong>{result.updated}</strong> updated, <strong>{result.passwordsSet}</strong> passwords set
              {result.skipped.length > 0 && <>, <strong className="text-destructive">{result.skipped.length}</strong> skipped</>}
              {result.removed > 0 && <>, <strong>{result.removed}</strong> other logins removed</>}.
            </p>
            {result.skipped.length > 0 && (
              <ul className="max-h-56 list-disc overflow-auto rounded border bg-muted/40 p-3 pl-6 text-[13px]">
                {result.skipped.map((s) => <li key={s.row}>Row {s.row}: {s.reason}</li>)}
              </ul>
            )}
            <DialogFooter><Button onClick={() => { setOpen(false); setResult(null); }}>Done</Button></DialogFooter>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              if (data.get("removeOthers") === "on" && !window.confirm("Delete every login that is not an admin and not in this sheet? This cannot be undone.")) return;
              startTransition(async () => {
                const r = await importDepartments(data);
                if (!r.ok) return void toast.error(r.error);
                toast.success(`Imported: ${r.created} new, ${r.updated} updated.`);
                setResult(r);
                router.refresh();
              });
            }}
          >
            <Field label="Excel file (.xlsx)" required>
              <Input type="file" name="file" accept=".xlsx" required aria-label="Excel file" />
            </Field>
            <label className="flex items-start gap-2 rounded border border-destructive/30 bg-destructive-soft p-2.5 text-sm">
              <input type="checkbox" name="removeOthers" className="mt-1" aria-label="Remove every other login" />
              <span>
                <strong>Remove every other login.</strong> Afterwards only the Office&apos;s admins and the logins in this sheet can sign in:
                old email logins, faculty accounts and demo accounts are deleted. Submissions and documents stay.
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="replacePasswords" className="mt-1" />
              <span>Also replace passwords of departments that have already signed in <span className="text-muted-foreground">(normally they keep theirs)</span></span>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Upload />}Import</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Add / edit ──────────────────────────────────────────────────────

type EditState = { dept: Department | null } | null;

function EditDialog({ state, close, campuses, onPassword }: {
  state: EditState; close: () => void; campuses: string[]; onPassword: (username: string, password: string) => void;
}) {
  const router = useRouter();
  const dept = state?.dept ?? null;
  const [form, setForm] = useState(() => ({
    username: dept?.username ?? "",
    name: dept?.name ?? "",
    school: dept?.school ?? "",
    campus: dept?.campus ?? "Bengaluru",
    hodName: dept?.hodName ?? "",
    hodEmail: dept?.hodEmail ?? "",
  }));
  const [pending, startTransition] = useTransition();
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: event.target.value });

  return (
    <Dialog open onOpenChange={(v) => !v && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{dept ? `Edit ${dept.username}` : "Add department"}</DialogTitle>
          <DialogDescription>
            {dept ? "Renaming moves the department's existing submissions and documents to the new name." : "A login is created with a generated password."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const r = await saveDepartmentRecord({ ...form, originalKey: dept?.key ?? "", passwordMode: "none" });
              if (!r.ok) return void toast.error(r.error);
              toast.success(dept ? "Department saved." : "Department added.");
              close();
              if (r.password) onPassword(form.username, r.password);
              router.refresh();
            });
          }}
        >
          <Field label="Username (department code)" required hint={dept ? "Cannot be changed." : "e.g. BNG_sos_btg"}>
            <Input required value={form.username} onChange={set("username")} readOnly={Boolean(dept)} />
          </Field>
          <Field label="Campus" required>
            <Select value={form.campus} onChange={set("campus")}>
              {campuses.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Department name" required className="sm:col-span-2">
            <Input required value={form.name} onChange={set("name")} />
          </Field>
          <Field label="School" className="sm:col-span-2">
            <Input value={form.school} onChange={set("school")} />
          </Field>
          <Field label="HoD name"><Input value={form.hodName} onChange={set("hodName")} /></Field>
          <Field label="HoD email" hint="Mail for this department goes here."><Input type="email" value={form.hodEmail} onChange={set("hodEmail")} /></Field>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={close}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending && <Loader2 className="animate-spin" />}{dept ? "Save" : "Add department"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Row ─────────────────────────────────────────────────────────────

function DepartmentRow({ d, onEdit, onPassword }: { d: Department; onEdit: () => void; onPassword: (u: string, p: string) => void }) {
  const router = useRouter();
  const [show, setShow] = useState(false);
  const [acting, setActing] = useState<"" | "reset" | "power">("");
  const [, startTransition] = useTransition();

  function reset() {
    if (!window.confirm(`Issue a new password for ${d.username}? The old one stops working.`)) return;
    setActing("reset");
    startTransition(async () => {
      const r = await resetDepartmentPassword(d.key);
      setActing("");
      if (!r.ok) return void toast.error(r.error);
      onPassword(d.username, r.password);
      router.refresh();
    });
  }
  function power() {
    if (d.active && !window.confirm(`Switch off the login ${d.username}? The department's records stay; it cannot sign in until switched back on.`)) return;
    setActing("power");
    startTransition(async () => {
      const r = await setDepartmentActive(d.key, !d.active);
      setActing("");
      if (!r.ok) return void toast.error(r.error);
      toast.success(d.active ? "Login switched off." : "Login switched on with a new password.");
      router.refresh();
    });
  }

  return (
    <TR className={cn(!d.active && "opacity-60")}>
      <TD>
        <span className="block font-semibold text-foreground">{d.name}</span>
        <span className="block text-xs text-muted-foreground">{d.hodName || "HoD not given"}{d.hodEmail && ` · ${d.hodEmail}`}</span>
      </TD>
      <TD className="text-[13px]">{d.school || "—"}</TD>
      <TD><Badge variant={d.campus === "Kochi" ? "warning" : "default"}>{d.campus || "—"}</Badge></TD>
      <TD>
        <button type="button" className="font-mono text-[13px] hover:underline" title="Copy username" onClick={() => copy(d.username, "Username")}>{d.username}</button>
      </TD>
      <TD>
        {!d.active ? (
          <Badge variant="muted">Login off</Badge>
        ) : d.issuedPassword ? (
          <span className="flex items-center gap-1.5">
            <code className="font-mono text-[13px]">{show ? d.issuedPassword : "••••••••••"}</code>
            <Button variant="ghost" size="sm" aria-label={show ? `Hide password for ${d.username}` : `Show password for ${d.username}`} onClick={() => setShow((v) => !v)}>
              {show ? <EyeOff /> : <Eye />}
            </Button>
            <Button variant="outline" size="sm" aria-label={`Copy password for ${d.username}`} onClick={() => copy(d.issuedPassword)}><Copy />Copy</Button>
          </span>
        ) : d.signedInAt ? (
          <Badge variant="success" title={`First signed in ${formatDateTime(d.signedInAt)}`}>Signed in</Badge>
        ) : (
          <Badge variant="muted" title="The password in the Office's login sheet. Reset to issue a new one that is shown here.">As in login sheet</Badge>
        )}
      </TD>
      <TD>
        <span className="flex flex-wrap justify-end gap-1.5">
          <Button variant="outline" size="sm" onClick={reset} disabled={acting !== "" || !d.active}>
            {acting === "reset" ? <Loader2 className="animate-spin" /> : <KeyRound />}Reset
          </Button>
          <Button variant="outline" size="sm" onClick={onEdit}><Pencil />Edit</Button>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/admin/departments/${encodeURIComponent(d.key)}`}>Record</Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={power} disabled={acting !== ""} aria-label={d.active ? `Switch off ${d.username}` : `Switch on ${d.username}`} title={d.active ? "Switch login off" : "Switch login on"}>
            {acting === "power" ? <Loader2 className="animate-spin" /> : <Power className={d.active ? "" : "text-success"} />}
          </Button>
        </span>
      </TD>
    </TR>
  );
}

// ── Page ────────────────────────────────────────────────────────────

export function DepartmentsAdmin({ departments, campuses, initial }: {
  departments: Department[];
  campuses: string[];
  initial: { campus: string; q: string; school: string };
}) {
  const [campus, setCampus] = useState(initial.campus);
  const [q, setQ] = useState(initial.q);
  const [school, setSchool] = useState(initial.school);
  const [importOpen, setImportOpen] = useState(false);
  const [edit, setEdit] = useState<EditState>(null);
  const [reveal, setReveal] = useState<{ username: string; password: string } | null>(null);

  const schools = useMemo(() => [...new Set(departments.map((d) => d.school).filter(Boolean))].sort(), [departments]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return departments.filter(
      (d) =>
        (!campus || d.campus === campus) &&
        (!school || d.school === school) &&
        (!needle || [d.name, d.username, d.school, d.hodName, d.hodEmail].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [departments, campus, school, q]);
  const notSignedIn = departments.filter((d) => d.active && !d.signedInAt).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" asChild>
          <a href="/api/admin/department-credentials" download><Download />Credential sheet</a>
        </Button>
        <Button variant="outline" onClick={() => setImportOpen(true)}><Upload />Import from Excel</Button>
        <Button onClick={() => setEdit({ dept: null })}><Plus />Add department</Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Campus" className="inline-flex rounded-full border bg-card p-1">
          {["", ...campuses].map((c) => (
            <button
              key={c || "all"}
              role="tab"
              aria-selected={campus === c}
              onClick={() => setCampus(c)}
              className={cn(
                "rounded-full px-4 py-1.5 text-[12.5px] font-semibold uppercase tracking-wider transition-colors",
                campus === c ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {c || "All"} <span className="ml-1 font-normal opacity-70">{c ? departments.filter((d) => d.campus === c).length : departments.length}</span>
            </button>
          ))}
        </div>
        <span className="text-sm text-muted-foreground">
          {shown.length} shown · {notSignedIn} not signed in yet
        </span>
      </div>

      <Card className="flex flex-wrap gap-2 p-3">
        <Input className="min-w-56 flex-1" placeholder="Search name, username, school or HoD" aria-label="Search departments" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="min-w-56 sm:w-72" aria-label="School" value={school} onChange={(e) => setSchool(e.target.value)}>
          <option value="">All schools</option>
          {schools.map((s) => <option key={s}>{s}</option>)}
        </Select>
        {(q || school || campus) && <Button variant="ghost" onClick={() => { setQ(""); setSchool(""); setCampus(""); }}>Clear</Button>}
      </Card>

      <Card className="overflow-hidden">
        <Table>
          <THead>
            <tr><TH>Department</TH><TH>School</TH><TH>Campus</TH><TH>Login</TH><TH>Password</TH><TH className="text-right">Actions</TH></tr>
          </THead>
          <TBody>
            {shown.length === 0 ? (
              <EmptyRow colSpan={6}>
                {departments.length === 0 ? "No departments yet. Import the credential sheet or add one." : "No department matches these filters."}
              </EmptyRow>
            ) : (
              shown.map((d) => (
                <DepartmentRow key={d.key} d={d} onEdit={() => setEdit({ dept: d })} onPassword={(username, password) => setReveal({ username, password })} />
              ))
            )}
          </TBody>
        </Table>
      </Card>

      <ImportDialog open={importOpen} setOpen={setImportOpen} />
      {edit && <EditDialog key={edit.dept?.key ?? "new"} state={edit} close={() => setEdit(null)} campuses={campuses} onPassword={(u, p) => setReveal({ username: u, password: p })} />}
      {reveal && <PasswordReveal {...reveal} onClose={() => setReveal(null)} />}
    </>
  );
}
