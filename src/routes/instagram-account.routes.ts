import { Router } from "express";
import {
  listAccounts,
  getAccount,
  syncAccount,
  disconnectAccount,
  getSyncStatus,
} from "../controllers/instagram-account.controller";
import { authApiKey } from "../middlewares/authApiKey";
import { syncLimiter } from "../middlewares/rateLimiters";

export const router = Router();

router.get("/", authApiKey, listAccounts);
router.get("/:igUserId", authApiKey, getAccount);
router.post("/:igUserId/sync", authApiKey, syncLimiter, syncAccount);
router.get("/:igUserId/status", authApiKey, getSyncStatus);
router.delete("/:igUserId", authApiKey, disconnectAccount);
