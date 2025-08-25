import type { Request, Response } from "express";
import axios from "axios";
import { prisma } from "../prisma";
import { mediaListQuerySchema } from "../schemas/media";
import { decrypt, encrypt } from "../lib/crypto";
import { logger } from "../lib/logger";
import { env } from "../config/env";

async function ensureTokensForAccount(igUserId: string) {
  const acc = await prisma.instagramAccount.findUnique({ where: { igUserId } });
  if (!acc) throw new Error("Account not found");

  let pageToken: string | null = null;

  // Validate user token and try to refresh if invalid/expired
  if (acc.encryptedUserToken) {
    try {
      let userToken = decrypt(acc.encryptedUserToken);
      const appAccess = `${env.FACEBOOK_APP_ID}|${env.FACEBOOK_APP_SECRET}`;
      try {
        const dbg = await axios.get("https://graph.facebook.com/debug_token", {
          params: { input_token: userToken, access_token: appAccess },
        });
        const valid = dbg?.data?.data?.is_valid;
        if (!valid) {
          // Try to refresh long-lived token (best-effort)
          try {
            const refresh = await axios.get(
              "https://graph.facebook.com/v21.0/oauth/access_token",
              {
                params: {
                  grant_type: "fb_exchange_token",
                  client_id: env.FACEBOOK_APP_ID,
                  client_secret: env.FACEBOOK_APP_SECRET,
                  fb_exchange_token: userToken,
                },
              }
            );
            if (refresh?.data?.access_token) {
              userToken = refresh.data.access_token;
              const expiresIn = refresh.data.expires_in as number | undefined;
              const tokenExpiresAt = expiresIn
                ? new Date(Date.now() + expiresIn * 1000)
                : null;
              await prisma.instagramAccount.update({
                where: { igUserId },
                data: {
                  encryptedUserToken: encrypt(userToken),
                  tokenExpiresAt,
                } as any,
              });
              logger.info({ igUserId }, "refreshed user token");
            }
          } catch (err) {
            logger.warn(
              { err, igUserId },
              "failed to refresh user token (best-effort)"
            );
          }
        }
      } catch (err) {
        logger.warn(
          { err, igUserId },
          "debug_token failed for user token (best-effort)"
        );
      }

      // Try to fetch page token using (possibly refreshed) user token
      try {
        const pages = await axios.get(
          "https://graph.facebook.com/v21.0/me/accounts",
          {
            params: { access_token: userToken, fields: "id,access_token" },
          }
        );
        const page = pages.data.data?.[0];
        if (page?.access_token) {
          pageToken = page.access_token;
          // persist updated page token
          await prisma.instagramAccount.update({
            where: { igUserId },
            data: {
              encryptedPageToken: pageToken ? encrypt(pageToken) : null,
            } as any,
          });
        }
      } catch (err) {
        logger.warn(
          { err, igUserId },
          "failed to fetch page token with user token (best-effort)"
        );
      }
    } catch (err) {
      logger.warn(
        { err, igUserId },
        "failed to decrypt user token (ensureTokens)"
      );
    }
  }

  // Fall back to stored page token if present
  if (!pageToken && acc.encryptedPageToken) {
    try {
      pageToken = decrypt(acc.encryptedPageToken);
    } catch (err) {
      logger.warn({ err, igUserId }, "failed to decrypt stored page token");
    }
  }

  return { pageToken };
}

async function fetchMediaUrlFromApi(mediaId: string, token: string) {
  // Prefer graph.instagram.com endpoint per IG docs
  try {
    const resp = await axios.get(`https://graph.instagram.com/${mediaId}`, {
      params: {
        fields: "id,media_type,media_url,thumbnail_url,permalink",
        access_token: token,
      },
    });
    return resp.data.media_url || resp.data.thumbnail_url || null;
  } catch (err) {
    // fallback to facebook graph endpoint
    try {
      const resp2 = await axios.get(
        `https://graph.facebook.com/v21.0/${mediaId}`,
        {
          params: {
            fields: "id,media_type,media_url,thumbnail_url,permalink",
            access_token: token,
          },
        }
      );
      return resp2.data.media_url || resp2.data.thumbnail_url || null;
    } catch (err2) {
      logger.warn({ err: err2, mediaId }, "failed to fetch media URL from API");
      return null;
    }
  }
}

export async function listMedia(req: Request, res: Response) {
  const { igUserId } = req.params;
  const parsed = mediaListQuerySchema.safeParse(req.query);
  if (!parsed.success)
    return res.status(400).json({ error: parsed.error.flatten() });
  const { limit = "20", cursor } = parsed.data;
  const take = Math.min(parseInt(limit, 10) || 20, 100);
  const where = { igUserId };
  // Ensure tokens/page token available for potential refreshes
  const { pageToken } = await ensureTokensForAccount(igUserId).catch((e) => {
    logger.warn({ err: e, igUserId }, "ensureTokensForAccount failed");
    return { pageToken: null };
  });

  const media = await prisma.instagramMedia.findMany({
    where,
    take,
    ...(cursor ? { skip: 1, cursor: { id: Number(cursor) } } : {}),
    orderBy: { timestamp: "desc" },
  });

  // Validate media URLs and refresh individual media URLs if missing or invalid
  for (const m of media) {
    let ok = !!m.mediaUrl;
    if (ok) {
      try {
        const head = await axios.head(m.mediaUrl!, { timeout: 5000 });
        if (head.status >= 400) ok = false;
      } catch (err) {
        ok = false;
      }
    }
    if (!ok && pageToken) {
      const fresh = await fetchMediaUrlFromApi(m.igMediaId, pageToken);
      if (fresh) {
        m.mediaUrl = fresh;
        try {
          await prisma.instagramMedia.update({
            where: { igMediaId: m.igMediaId },
            data: { mediaUrl: fresh },
          });
        } catch (e) {
          logger.warn(
            { err: e, igMediaId: m.igMediaId },
            "failed to update mediaUrl in DB"
          );
        }
      }
    }
  }
  res.json({
    items: media,
    nextCursor: media.length ? media[media.length - 1].id : null,
  });
}

export async function proxyImage(req: Request, res: Response) {
  const { igUserId, mediaId } = req.params;
  // Try by IG media ID first, then by internal numeric id
  let media = await prisma.instagramMedia.findUnique({
    where: { igMediaId: mediaId },
  });
  if (!media) {
    logger.warn({ igUserId, mediaId }, "proxy: media not found by igMediaId");
    const asNum = Number(mediaId);
    if (!Number.isNaN(asNum)) {
      media = await prisma.instagramMedia.findUnique({ where: { id: asNum } });
      if (media) {
        logger.warn(
          { igUserId, mediaId, asNum },
          "proxy: media found by internal id (should use igMediaId)"
        );
      }
    }
  }
  if (!media) {
    logger.error(
      { igUserId, mediaId },
      "proxy: media not found, returning 404"
    );
    return res.status(404).json({ error: "Media not found" });
  }
  let url = media.mediaUrl || media.thumbnailUrl || media.permalink;
  if (!url) {
    logger.error(
      { igUserId, mediaId },
      "proxy: no media URL available, returning 404"
    );
    return res.status(404).json({ error: "No media URL available" });
  }
  // Always use browser-like headers
  const headers = {
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
    Referer: media.permalink || "https://www.instagram.com/",
  };
  logger.info({ igUserId, mediaId, url, headers }, "proxy: fetching image");
  try {
    const resp = await axios.get(url, {
      responseType: "stream",
      timeout: 15000,
      headers,
      maxRedirects: 5,
    });
    let contentType = resp.headers["content-type"] || "image/jpeg";
    logger.info(
      {
        igUserId,
        mediaId,
        url,
        status: resp.status,
        contentType,
        respHeaders: resp.headers,
      },
      "proxy: fetch response"
    );
    if (!contentType.startsWith("image/")) {
      logger.warn(
        { contentType, url, igUserId, mediaId, respHeaders: resp.headers },
        "proxy: non-image content received, returning 502"
      );
      return res.status(502).json({
        error: "Failed to fetch image: remote server did not return an image.",
      });
    }
    res.setHeader("content-type", contentType);
    // Force headers for cross-origin image sharing
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Vary", "Origin, Accept");
    return resp.data.pipe(res);
  } catch (err: any) {
    const status = err?.response?.status;
    const respHeaders = err?.response?.headers;
    logger.error(
      { err, url, igUserId, mediaId, status, respHeaders },
      "proxy image fetch failed"
    );
    // On 403, try to refresh the media URL and retry
    if (status === 403 || status === 401) {
      try {
        const { pageToken } = await ensureTokensForAccount(igUserId).catch(
          (e) => {
            logger.warn(
              { err: e, igUserId },
              "ensureTokensForAccount failed in proxy"
            );
            return { pageToken: null };
          }
        );
        if (pageToken) {
          const fresh = await fetchMediaUrlFromApi(media.igMediaId, pageToken);
          if (fresh && fresh !== media.mediaUrl) {
            // update DB and retry
            try {
              await prisma.instagramMedia.update({
                where: { igMediaId: media.igMediaId },
                data: { mediaUrl: fresh },
              });
              url = fresh;
            } catch (e) {
              logger.warn(
                { err: e, igMediaId: media.igMediaId },
                "failed to update mediaUrl in DB (proxy retry)"
              );
            }
            // retry fetch with refreshed URL
            if (!url) {
              logger.error(
                { igUserId, mediaId },
                "proxy: no media URL after refresh, returning 404"
              );
              res
                .status(404)
                .json({ error: "No media URL available after refresh" });
              return;
            }
            try {
              const retr = await axios.get(url, {
                responseType: "stream",
                timeout: 15000,
                headers,
                maxRedirects: 5,
              });
              logger.info(
                {
                  igUserId,
                  mediaId,
                  url,
                  status: retr.status,
                  contentType: retr.headers["content-type"],
                  respHeaders: retr.headers,
                },
                "proxy: fetch response after refresh"
              );
              res.setHeader(
                "content-type",
                retr.headers["content-type"] || "application/octet-stream"
              );
              // Force headers for cross-origin image sharing (refresh case)
              res.setHeader("Access-Control-Allow-Origin", "*");
              res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
              res.setHeader(
                "Cross-Origin-Opener-Policy",
                "same-origin-allow-popups"
              );
              res.setHeader("Vary", "Origin, Accept");
              return retr.data.pipe(res);
            } catch (err2: any) {
              logger.error(
                { err: err2, igUserId, mediaId },
                "proxy retry after refresh failed"
              );
            }
          }
        }
      } catch (innerErr) {
        logger.error(
          { err: innerErr, igUserId, mediaId },
          "failed to refresh media URL after 403"
        );
      }
    }
    logger.error({ igUserId, mediaId }, "proxy: final 502 returned");
    res.status(502).json({ error: "Failed to fetch image" });
  }
}

/**
 * @openapi
 * /media/{igUserId}:
 *   get:
 *     summary: List media for an Instagram account
 *     tags:
 *       - Media
 *     parameters:
 *       - in: path
 *         name: igUserId
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *       - in: query
 *         name: cursor
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Paginated media list
 */
