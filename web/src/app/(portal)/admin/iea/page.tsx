import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/data";
import { listAllIea } from "@/lib/iea";
import { countIeaLinkUsers, getIeaLink } from "@/lib/iea-link";
import { PageHeader } from "@/components/ui/page";
import { IeaAdmin } from "../admin-client";
import { IeaLinkCard } from "./iea-link-card";

export const metadata: Metadata = { title: "IEA submissions" };

export default async function AdminIeaPage() {
  await requireAdmin();
  const [submissions, link, joined, settings] = await Promise.all([listAllIea(), getIeaLink(), countIeaLinkUsers(), getSettings()]);
  return (
    <>
      <PageHeader title="IEA submissions" description="Innovation & Emerging Areas: share the link, then see every submission here." />
      <IeaLinkCard token={link?.token ?? ""} enabled={link?.enabled ?? false} createdAt={link?.createdAt ?? ""} joined={joined} ieaOpen={settings.iea_enabled} />
      <IeaAdmin submissions={submissions} />
    </>
  );
}
