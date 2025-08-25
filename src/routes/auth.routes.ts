import { Router } from "express";
import { startAuth, facebookCallback } from "../controllers/auth.controller";
import { authCallbackLimiter } from "../middlewares/rateLimiters";

export const router = Router();

router.get("/facebook/start", startAuth); // génère l'URL
router.get("/facebook/callback", authCallbackLimiter, facebookCallback); // callback
