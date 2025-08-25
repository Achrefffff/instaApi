import type { Request, Response } from "express";
import axios from "axios";
import { env } from "../config/env";
import { prisma } from "../prisma";
import { encrypt } from "../lib/crypto";
import { logger } from "../lib/logger";
import { syncMediaForAccount } from "../services/media-sync.service";
import { generateState, consumeState } from "../utils/stateStore";

// GET /api/auth/facebook/start
export function startAuth(req: Request, res: Response) {
  // Use a stable Shopify admin URL as the default return destination to avoid
  // ephemeral tunnel URLs. If you need to override this, pass an allowed
  // return_to explicitly and add it to the allowlist in the callback logic.
  const defaultReturnTo =
    "https://admin.shopify.com/store/ooauth-test/apps/linkit-4/app";
  const returnTo =
    (req.query.return_to as string) ||
    (req.query.returnTo as string) ||
    defaultReturnTo;
  const state = generateState(returnTo);
  const redirectUri = `${env.APP_BASE_URL}/api/auth/facebook/callback`;
  const authUrl = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${
    env.FACEBOOK_APP_ID
  }&redirect_uri=${encodeURIComponent(
    redirectUri
  )}&scope=public_profile,pages_show_list,pages_read_engagement,instagram_basic,business_management&response_type=code&state=${state}`;
  // If caller expects a redirect immediately (e.g. browser), send Location header
  if (req.query.redirect === "true") return res.redirect(authUrl);
  res.json({ url: authUrl, state });
}

/**
 * @openapi
 * /auth/facebook/start:
 *   get:
 *     summary: Start Facebook OAuth and return redirect URL
 *     tags:
 *       - Auth
 *     responses:
 *       200:
 *         description: Object containing the auth URL
 */

// GET /api/auth/facebook/callback
export async function facebookCallback(req: Request, res: Response) {
  const { code, error, state } = req.query as {
    code?: string;
    error?: string;
    state?: string;
  };
  if (error) return res.status(400).json({ error });
  if (!code) return res.status(400).json({ error: "Missing code" });
  if (!state) return res.status(400).json({ error: "Invalid state" });
  const consumed = consumeState(state);
  if (!consumed) return res.status(400).json({ error: "Invalid state" });
  const redirectUri = `${env.APP_BASE_URL}/api/auth/facebook/callback`;
  try {
    // 1. Code -> short-lived user token
    const tokenResp = await axios.get(
      "https://graph.facebook.com/v21.0/oauth/access_token",
      {
        params: {
          client_id: env.FACEBOOK_APP_ID,
          client_secret: env.FACEBOOK_APP_SECRET,
          redirect_uri: redirectUri,
          code,
        },
      }
    );
    const shortUserToken = tokenResp.data.access_token as string;

    // 2. Short -> long-lived user token
    const longResp = await axios.get(
      "https://graph.facebook.com/v21.0/oauth/access_token",
      {
        params: {
          grant_type: "fb_exchange_token",
          client_id: env.FACEBOOK_APP_ID,
          client_secret: env.FACEBOOK_APP_SECRET,
          fb_exchange_token: shortUserToken,
        },
      }
    );
    const longUserToken = longResp.data.access_token as string;
    const expiresIn = longResp.data.expires_in as number | undefined;
    const tokenExpiresAt = expiresIn
      ? new Date(Date.now() + expiresIn * 1000)
      : null;

    // 3. Get pages with IG account
    const pagesResp = await axios.get(
      "https://graph.facebook.com/v21.0/me/accounts",
      {
        params: {
          access_token: longUserToken,
          fields: "id,name,access_token,instagram_business_account",
        },
      }
    );

    const pages = pagesResp.data.data as any[];
    const results: any[] = [];

    for (const p of pages) {
      if (!p.instagram_business_account) continue;
      const igId = p.instagram_business_account.id;
      // 4. IG profile
      const igProfileResp = await axios.get(
        `https://graph.facebook.com/v21.0/${igId}`,
        {
          params: {
            access_token: p.access_token,
            fields:
              "id,username,profile_picture_url,followers_count,follows_count,media_count",
          },
        }
      );
      const profile = igProfileResp.data;

      // Upsert
      const entity = await prisma.instagramAccount.upsert({
        where: { igUserId: profile.id },
        update: {
          username: profile.username,
          profilePictureUrl: profile.profile_picture_url,
          followersCount: profile.followers_count,
          followsCount: profile.follows_count,
          mediaCount: profile.media_count,
          pageId: p.id,
          encryptedPageToken: encrypt(p.access_token),
          encryptedUserToken: encrypt(longUserToken),
          tokenExpiresAt,
        },
        create: {
          igUserId: profile.id,
          username: profile.username,
          profilePictureUrl: profile.profile_picture_url,
          followersCount: profile.followers_count,
          followsCount: profile.follows_count,
          mediaCount: profile.media_count,
          pageId: p.id,
          encryptedPageToken: encrypt(p.access_token),
          encryptedUserToken: encrypt(longUserToken),
          tokenExpiresAt,
        },
      });
      results.push(entity);
      // lancer ingestion médias (non bloquante)
      syncMediaForAccount(entity.igUserId)
        .then((r) =>
          logger.info(
            { igUserId: entity.igUserId, new: r.newCount },
            "media sync done"
          )
        )
        .catch((err) => logger.warn({ err }, "media sync failed"));
    }

    // Redirect back to caller app. Prefer state.returnTo, otherwise fall back to a
    // pre-defined Shopify app URL. Strip any fragment (e.g. Facebook's "#_=_") to keep
    // redirects clean.
    try {
      const defaultReturn =
        "https://admin.shopify.com/store/ooauth-test/apps/linkit-4/app";
      // Allowlist of hostnames we accept from returnTo to avoid open redirect
      const allowedHosts = ["ooauth-test.myshopify.com", "admin.shopify.com"];
      let chosen = defaultReturn;
      if (consumed.returnTo) {
        try {
          const candidate = String(consumed.returnTo).split("#")[0];
          const candUrl = new URL(candidate);
          if (allowedHosts.includes(candUrl.hostname)) {
            chosen = candidate;
          } else {
            logger.warn(
              { candidate: candidate },
              "returnTo hostname not allowed, using default"
            );
          }
        } catch (innerErr) {
          logger.warn(
            { err: innerErr, returnTo: consumed.returnTo },
            "invalid returnTo, using default"
          );
        }
      }
      const url = new URL(chosen);
      const igs = results.map((r) => r.igUserId).join(",");
      url.searchParams.set("instagram", "connected");
      url.searchParams.set("linked", String(results.length));
      if (igs) url.searchParams.set("igUserIds", igs);
      logger.info({ redirectTo: url.toString() }, "oauth redirect");
      return res.redirect(url.toString());
    } catch (e) {
      // If constructing the URL fails, return JSON as a safe fallback
      logger.warn(
        { err: e, returnTo: consumed.returnTo },
        "invalid returnTo, returning JSON"
      );
    }

    res.json({ linked: results.length, accounts: results });
  } catch (e: any) {
    logger.error(e, "facebook callback error");
    res.status(500).json({ error: e?.response?.data || e.message });
  }
}

/**
 * @openapi
 * /auth/facebook/callback:
 *   get:
 *     summary: Facebook OAuth callback endpoint
 *     tags:
 *       - Auth
 *     parameters:
 *       - in: query
 *         name: code
 *         schema:
 *           type: string
 *       - in: query
 *         name: state
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Linked accounts
 */
