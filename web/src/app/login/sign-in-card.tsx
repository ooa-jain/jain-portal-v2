"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { SignInPage } from "@/components/ui/sign-in";
import { signInWithPassword } from "@/app/actions/auth";

/** The portal's sign-in, using the shared SignInPage layout. */
export function SignInCard({ domain, next = "" }: { domain: string; next?: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "password">("");
  const [, startTransition] = useTransition();

  function go(kind: "password", run: () => ReturnType<typeof signInWithPassword>) {
    setError("");
    setBusy(kind);
    startTransition(async () => {
      const result = await run();
      if (!result.ok) {
        setError(result.error);
        setBusy("");
        return;
      }
      router.replace(result.redirectTo);
      router.refresh();
    });
  }

  function handleSignIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    if (!email || !password) {
      setError("Enter your username or email, and your password.");
      return;
    }
    go("password", () => signInWithPassword(email, password, form.get("rememberMe") === "on", next));
  }

  return (
    <SignInPage
      logo={<Image src="/brand/jain-logo.png" alt="JAIN (Deemed-to-be University)" width={900} height={223} priority className="h-[clamp(32px,5.4vh,44px)] w-auto" />}
      title={
        <span className="font-light tracking-tighter text-foreground">
          Welcome to <span className="font-semibold">Jain OOA Portal</span>
        </span>
      }
      description="Departments sign in with the username and password issued by the Office of Academic Affairs (e.g. BNG_sos_btg). Faculty and staff use their university email."
      emailPlaceholder={`BNG_sos_btg or name@${domain}`}
      heroImageSrc="/login/campus-poster.jpg"
      heroVideoSrc="/login/campus.mp4"
      heroOverlay={<Image src="/brand/jain-logo-light.png" alt="" width={900} height={223} className="h-11 w-auto drop-shadow-[0_2px_10px_rgba(0,0,0,.35)]" />}
      error={error || undefined}
      pending={busy === "password"}
      resetPasswordLabel="Forgot password?"
      onSignIn={handleSignIn}
      onResetPassword={() => setError("Passwords are issued by the Office of Academic Affairs. Ask them to reset yours.")}
      footer={<>No account? Ask the Office of Academic Affairs.</>}
    />
  );
}
