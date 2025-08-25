// GET /api/accounts/:igUserId/status
export async function getSyncStatus(req: Request, res: Response) {
  const { igUserId } = req.params;
  const status = await prisma.instagramSyncStatus.findUnique({
    where: { igUserId },
  });
  if (!status) return res.status(404).json({ error: "No sync status found" });
  res.json(status);
}
import type { Request, Response } from "express";
import axios from "axios";
import { prisma } from "../prisma";
import { syncMediaForAccount } from "../services/media-sync.service";
import { decrypt } from "../lib/crypto";
import { logger } from "../lib/logger";
import { env } from "../config/env";

export async function listAccounts(_req: Request, res: Response) {
  const accounts = await prisma.instagramAccount.findMany({
    orderBy: { createdAt: "desc" },
  });
  res.json(accounts);
}

/**
 * @openapi
 * /accounts:
 *   get:
 *     summary: List Instagram accounts
 *     tags:
 *       - Accounts
 *     responses:
 *       200:
 *         description: Array of accounts
 */

export async function getAccount(req: Request, res: Response) {
  const { igUserId } = req.params;
  const acc = await prisma.instagramAccount.findUnique({ where: { igUserId } });
  if (!acc) return res.status(404).json({ error: "Not found" });
  res.json(acc);
}

/**
 * @openapi
 * /accounts/{igUserId}:
 *   get:
 *     summary: Get an Instagram account by igUserId
 *     tags:
 *       - Accounts
 *     parameters:
 *       - in: path
 *         name: igUserId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Account object
 *       404:
 *         description: Not found
 */

export async function syncAccount(req: Request, res: Response) {
  const { igUserId } = req.params;
  const acc = await prisma.instagramAccount.findUnique({ where: { igUserId } });
  if (!acc) return res.status(404).json({ error: "Not found" });
  syncMediaForAccount(igUserId)
    .then((r) => {
      res.json({ status: "done", new: r.newCount });
    })
    .catch((err) => {
      res.status(500).json({ error: err.message });
    });
}

/**
 * @openapi
 * /accounts/{igUserId}:
 *   delete:
 *     summary: Disconnect and remove an Instagram account
 *     tags:
 *       - Accounts
 *     parameters:
 *       - in: path
 *         name: igUserId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Account disconnected and removed
 *       404:
 *         description: Not found
 */
export async function disconnectAccount(req: Request, res: Response) {
  const { igUserId } = req.params;
  const acc = await prisma.instagramAccount.findUnique({ where: { igUserId } });
  if (!acc) return res.status(404).json({ error: "Not found" });

  // Best-effort: validate and revoke app permissions using the stored user token.
  // Use debug_token to check validity first; if valid, call me/permissions. Also
  // attempt to revoke page-level permissions if pageId and page token exist.
  if (acc.encryptedUserToken) {
    try {
      const token = decrypt(acc.encryptedUserToken);
      const appAccess = `${env.FACEBOOK_APP_ID}|${env.FACEBOOK_APP_SECRET}`;
      try {
        const dbg = await axios.get("https://graph.facebook.com/debug_token", {
          params: { input_token: token, access_token: appAccess },
        });
        const valid = dbg?.data?.data?.is_valid;
        if (!valid) {
          logger.warn(
            { igUserId, dbg: dbg.data },
            "user token not valid, skipping revoke"
          );
        } else {
          try {
            const resp = await axios.delete(
              "https://graph.facebook.com/v21.0/me/permissions",
              {
                params: { access_token: token },
              }
            );
            logger.info(
              { igUserId, resp: resp.data },
              "revoked facebook user permissions"
            );
          } catch (err: any) {
            // Log full axios error response if available for debugging
            logger.warn(
              { igUserId, err: err?.response?.data || err },
              "failed to call facebook revoke endpoint (best-effort)"
            );
          }

          // Attempt page-level revoke if we have pageId and page token
          if (acc.pageId && acc.encryptedPageToken) {
            try {
              const pageToken = decrypt(acc.encryptedPageToken);
              try {
                const pResp = await axios.delete(
                  `https://graph.facebook.com/v21.0/${acc.pageId}/permissions`,
                  { params: { access_token: pageToken } }
                );
                logger.info(
                  { igUserId, pageId: acc.pageId, resp: pResp.data },
                  "revoked page permissions"
                );
              } catch (err: any) {
                logger.warn(
                  {
                    igUserId,
                    pageId: acc.pageId,
                    err: err?.response?.data || err,
                  },
                  "failed to revoke page permissions (best-effort)"
                );
              }
            } catch (err: any) {
              logger.warn(
                { igUserId, err },
                "failed to decrypt page token before page revoke"
              );
            }
          }
        }
      } catch (err: any) {
        logger.warn(
          { igUserId, err: err?.response?.data || err },
          "debug_token call failed (best-effort), attempting revoke anyway"
        );
        // Try revoke anyway if debug_token failed unexpectedly
        try {
          await axios.delete(
            "https://graph.facebook.com/v21.0/me/permissions",
            {
              params: { access_token: token },
            }
          );
          logger.info(
            { igUserId },
            "revoked facebook user permissions (no debug)"
          );
        } catch (err2: any) {
          logger.warn(
            { igUserId, err: err2?.response?.data || err2 },
            "failed to revoke facebook user permissions after debug failure"
          );
        }
      }
    } catch (err: any) {
      logger.warn(
        { err, igUserId },
        "failed to decrypt user token before revoke"
      );
    }
  }

  // Soft-delete: mark account inactive and clear stored tokens. Keep media and
  // sync history for audit.
  await prisma.instagramAccount.update({
    where: { igUserId },
    // cast to any because Prisma client types need regeneration after schema change
    data: {
      isActive: false,
      encryptedPageToken: null,
      encryptedUserToken: null,
      tokenExpiresAt: null,
    } as any,
  });

  // For disconnect only, redirect back to the stable admin URL when requested.
  const adminUrl =
    "https://admin.shopify.com/store/ooauth-test/apps/linkit-4/app";
  if (String(req.query.redirect) === "true") {
    try {
      logger.info(
        { redirectTo: adminUrl, igUserId },
        "disconnect redirect to admin"
      );
      return res.redirect(adminUrl);
    } catch (e) {
      logger.warn(
        { err: e, adminUrl },
        "failed to redirect to admin URL, returning JSON"
      );
    }
  }

  res.json({ disconnected: true, igUserId });
}

/**
 * @openapi
 * /accounts/{igUserId}/sync:
 *   post:
 *     summary: Force a media sync for an Instagram account
 *     tags:
 *       - Accounts
 *     parameters:
 *       - in: path
 *         name: igUserId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Sync result
 */

/**
 * @openapi
 * /accounts/{igUserId}/status:
 *   get:
 *     summary: Get last sync status for an Instagram account
 *     tags:
 *       - Accounts
 *     parameters:
 *       - in: path
 *         name: igUserId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Sync status object
 *       404:
 *         description: No sync status found
 */
