import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Document } from "mongodb";
import { collections } from "./db";
import { nowStamp, str } from "./utils";

/**
 * The one IEA link the Office of Academic Affairs shares. Only admins create,
 * switch off or replace it. Anyone who opens it registers once (or logs in)
 * and can then fill Innovation & Emerging Areas.
 */

export type IeaLink = { token: string; enabled: boolean; createdAt: string; createdBy: string };

const ID = "iea_link" as unknown as Document["_id"];

export async function getIeaLink(): Promise<IeaLink | null> {
  const doc = await collections.settings().findOne({ _id: ID });
  if (!doc?.token) return null;
  return { token: str(doc.token), enabled: doc.enabled !== false, createdAt: str(doc.created_at), createdBy: str(doc.created_by) };
}

/** A new link; the old one stops working. */
export async function createIeaLink(by: string): Promise<IeaLink> {
  const token = randomBytes(18).toString("base64url");
  const now = nowStamp();
  await collections.settings().updateOne({ _id: ID }, { $set: { token, enabled: true, created_at: now, created_by: by } }, { upsert: true });
  return { token, enabled: true, createdAt: now, createdBy: by };
}

export async function setIeaLinkEnabled(enabled: boolean) {
  await collections.settings().updateOne({ _id: ID }, { $set: { enabled } });
}

/** True when the token is the current link and it is switched on. */
export async function ieaLinkIsLive(token: string): Promise<boolean> {
  const link = await getIeaLink();
  if (!link?.enabled || !token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(link.token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Give a signed-in account IEA access through the link. */
export async function grantIeaThroughLink(email: string) {
  await collections.users().updateOne({ email }, { $set: { iea_link_granted: true, iea_link_at: nowStamp() } });
}

export async function countIeaLinkUsers(): Promise<number> {
  return collections.users().countDocuments({ iea_link_granted: true });
}
