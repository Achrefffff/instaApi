import axios from "axios";
import { prisma } from "../prisma";
import { decrypt } from "../lib/crypto";
import { logger } from "../lib/logger";

export async function syncMediaForAccount(igUserId: string) {
  const account = await prisma.instagramAccount.findUnique({
    where: { igUserId },
  });
  if (!account) throw new Error("Account not found");
  if (!account.encryptedPageToken) throw new Error("Missing page token");
  let pageToken: string;
  let lastSyncError: string | null = null;
  let newCount = 0;
  try {
    pageToken = decrypt(account.encryptedPageToken);
    let after: string | undefined;
    const seen = new Set<string>();
    do {
      const resp = await axios.get(
        `https://graph.facebook.com/v21.0/${igUserId}/media`,
        {
          params: {
            access_token: pageToken,
            fields:
              "id,media_type,media_url,thumbnail_url,permalink,caption,timestamp,children{media_type,media_url,thumbnail_url}",
            limit: 50,
            after,
          },
        }
      );
      const data = resp.data.data as any[];
      for (const m of data) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        try {
          await prisma.instagramMedia.upsert({
            where: { igMediaId: m.id },
            update: {
              mediaType: m.media_type,
              mediaUrl: m.media_url,
              thumbnailUrl: m.thumbnail_url,
              permalink: m.permalink,
              caption: m.caption,
              timestamp: m.timestamp ? new Date(m.timestamp) : null,
              childrenJson: m.children || null,
            },
            create: {
              igMediaId: m.id,
              igUserId,
              mediaType: m.media_type,
              mediaUrl: m.media_url,
              thumbnailUrl: m.thumbnail_url,
              permalink: m.permalink,
              caption: m.caption,
              timestamp: m.timestamp ? new Date(m.timestamp) : null,
              childrenJson: m.children || null,
            },
          });
          newCount++;
        } catch (e) {
          logger.warn(e, "Failed upsert media");
        }
      }
      after =
        resp.data.paging?.cursors?.after && data.length
          ? resp.data.paging.cursors.after
          : undefined;
      if (!data.length) break;
    } while (after && newCount < 500);
    await prisma.instagramSyncStatus.upsert({
      where: { igUserId },
      update: {
        lastSyncedAt: new Date(),
        lastSyncStatus: "success",
        lastSyncNewCount: newCount,
        lastSyncError: null,
      },
      create: {
        igUserId,
        lastSyncedAt: new Date(),
        lastSyncStatus: "success",
        lastSyncNewCount: newCount,
        lastSyncError: null,
      },
    });
    logger.info({ igUserId, newCount }, "Sync complete");
    return { newCount };
  } catch (e: any) {
    lastSyncError = e?.message || "Unknown error";
    await prisma.instagramSyncStatus.upsert({
      where: { igUserId },
      update: {
        lastSyncedAt: new Date(),
        lastSyncStatus: "error",
        lastSyncNewCount: newCount,
        lastSyncError,
      },
      create: {
        igUserId,
        lastSyncedAt: new Date(),
        lastSyncStatus: "error",
        lastSyncNewCount: newCount,
        lastSyncError,
      },
    });
    logger.error({ igUserId, err: lastSyncError }, "Sync failed");
    throw e;
  }
}
