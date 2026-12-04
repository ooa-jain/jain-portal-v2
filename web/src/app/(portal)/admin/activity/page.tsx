import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { collections } from "@/lib/db";
import { listActivity } from "@/lib/departments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyRow, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Activity log" };

const PAGE = 100;

/** Sign-ins, sign-outs and Office actions, newest first (kept for a year). */
export default async function ActivityPage({ searchParams }: PageProps<"/admin/activity">) {
  await requireAdmin();
  const params = await searchParams;
  const page = Math.max(1, Math.min(10000, Number(params.page) || 1));
  const who = typeof params.who === "string" ? params.who.trim().toLowerCase().slice(0, 200) : "";
  const filter = who ? { who } : {};
  const [rows, total] = await Promise.all([listActivity(PAGE, (page - 1) * PAGE, filter), collections.activity().countDocuments(filter)]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (p: number) => `/admin/activity?page=${p}${who ? `&who=${encodeURIComponent(who)}` : ""}`;

  return (
    <>
      <PageHeader title="Activity log" description={who ? `Showing ${who} only.` : "Sign-ins, sign-outs and changes made by the Office, kept for a year."} />
      <form className="flex gap-2" action="/admin/activity">
        <input name="who" defaultValue={who} placeholder="Username or email" aria-label="Filter by username or email" className="h-9 w-72 rounded-md border bg-card px-3 text-sm" />
        <Button type="submit" size="sm">Filter</Button>
        {who && <Button variant="ghost" size="sm" asChild><Link href="/admin/activity">Clear</Link></Button>}
      </form>
      <Card className="overflow-hidden">
        <Table>
          <THead><tr><TH>When</TH><TH>Who</TH><TH>Action</TH><TH>Detail</TH></tr></THead>
          <TBody>
            {rows.length === 0 ? <EmptyRow colSpan={4}>No activity recorded.</EmptyRow> : rows.map((a) => (
              <TR key={a.id}>
                <TD className="whitespace-nowrap font-mono text-[12px]">{formatDateTime(a.at)}</TD>
                <TD className="text-[13px]"><Link href={`/admin/activity?who=${encodeURIComponent(a.who)}`} className="hover:underline">{a.who}</Link></TD>
                <TD><Badge variant={a.action === "login.failed" ? "destructive" : "muted"}>{a.action}</Badge></TD>
                <TD className="text-[12.5px] text-muted-foreground">{a.target || "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      {pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Page {page} of {pages} · {total} entries</span>
          <span className="flex gap-2">
            {page > 1 && <Button variant="outline" size="sm" asChild><Link href={link(page - 1)}>Newer</Link></Button>}
            {page < pages && <Button variant="outline" size="sm" asChild><Link href={link(page + 1)}>Older</Link></Button>}
          </span>
        </div>
      )}
    </>
  );
}
