"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { completeDepartmentProfile, signOut } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";

export function WelcomeForm({
  department,
  username,
  domain,
  initialName,
  initialEmail,
}: {
  department: string;
  username: string;
  domain: string;
  initialName: string;
  initialEmail: string;
}) {
  const router = useRouter();
  const [hodName, setHodName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!email.trim().toLowerCase().endsWith(`@${domain}`)) return void setError(`Use the HoD's Jain University email (ending @${domain}).`);
    if (password && password !== confirm) return void setError("The two passwords do not match.");
    startTransition(async () => {
      const result = await completeDepartmentProfile({ hodName, email, newPassword: password });
      if (!result.ok) return void setError(result.error);
      toast.success("Profile saved. Welcome to the portal.");
      router.replace("/");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-muted-foreground">First sign-in · {username}</p>
        <CardTitle className="text-2xl">Set up {department || "your department"}</CardTitle>
        <CardDescription>
          Tell us who the Head of Department is. Reminders, faculty responses and approvals are emailed to this address,
          and the name appears on your readiness and closure forms.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field label="HoD full name" required>
            <Input value={hodName} onChange={(e) => setHodName(e.target.value)} placeholder="Dr. / Prof. full name" autoComplete="name" required />
          </Field>
          <Field label="HoD Jain University email" required hint={`Must end with @${domain}.`}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={`name@${domain}`} autoComplete="email" required />
          </Field>
          <div className="grid gap-5 border-t pt-5 sm:grid-cols-2">
            <Field label="New password (optional)" hint="Replace the password the Office issued. At least 8 characters, letters and numbers.">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
            <Field label="Confirm new password">
              <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" disabled={!password} />
            </Field>
          </div>
          {error && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive">{error}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="ghost" onClick={() => startTransition(() => signOut())}>Sign out</Button>
            <Button type="submit" disabled={pending || !hodName.trim() || !email.trim()}>
              {pending ? <Loader2 className="animate-spin" /> : <ArrowRight />}
              Save and continue
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
