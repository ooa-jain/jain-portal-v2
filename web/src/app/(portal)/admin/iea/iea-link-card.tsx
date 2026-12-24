"use client";

import { useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Link2, Loader2, Power, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { newIeaLink, switchIeaLink } from "@/app/actions/iea-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/utils";

const noSubscribe = () => () => {};

/** Admin only: the one IEA link to share. Anyone who opens it registers once and fills IEA. */
export function IeaLinkCard({
  token,
  enabled,
  createdAt,
  joined,
  ieaOpen,
}: {
  token: string;
  enabled: boolean;
  createdAt: string;
  joined: number;
  ieaOpen: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // The full address needs the browser's origin; read it after mount so server and client render alike.
  const origin = useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");
  const link = token ? `${origin}/iea-link/${token}` : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("IEA link copied.");
    } catch {
      toast.error("Could not copy. Select the link and copy it manually.");
    }
  }

  function create() {
    if (token && !window.confirm("Make a new link? The current link stops working for anyone who has not registered yet.")) return;
    startTransition(async () => {
      const result = await newIeaLink();
      if (!result.ok) return void toast.error(result.error);
      toast.success(token ? "New IEA link made. The old one no longer works." : "IEA link made. Copy it and share it.");
      router.refresh();
    });
  }

  function toggle() {
    startTransition(async () => {
      const result = await switchIeaLink(!enabled);
      if (!result.ok) return void toast.error(result.error);
      toast.success(enabled ? "IEA link switched off." : "IEA link switched on.");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <CardTitle className="flex items-center gap-2">
            Shareable IEA link
            {token && (enabled ? <Badge variant="success">On</Badge> : <Badge variant="destructive">Off</Badge>)}
          </CardTitle>
          <CardDescription>
            Only the Office makes and shares this link. Anyone who opens it registers once with their name, email and a new password
            (or logs in), then fills Innovation &amp; Emerging Areas. Every entry appears in the list below.
          </CardDescription>
        </div>
        {token && <span className="text-[12.5px] text-muted-foreground">{joined} joined through the link · made {formatDateTime(createdAt)}</span>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!ieaOpen && (
          <p className="rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-[13px] text-destructive">
            IEA is switched off in Settings, so the link shows &ldquo;IEA is closed&rdquo;. Switch IEA on in Settings to use it.
          </p>
        )}
        {token ? (
          <div className="flex flex-wrap gap-2">
            <Input readOnly aria-label="IEA link" value={link} onFocus={(e) => e.target.select()} className="min-w-64 flex-1 font-mono text-xs" />
            <Button variant="outline" onClick={copy} disabled={!enabled}><Copy />Copy</Button>
            <Button variant="outline" onClick={toggle} disabled={pending}><Power />{enabled ? "Switch off" : "Switch on"}</Button>
            <Button variant="ghost" onClick={create} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <RefreshCw />}New link</Button>
          </div>
        ) : (
          <div>
            <Button onClick={create} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Link2 />}Make the IEA link</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
