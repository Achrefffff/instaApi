import { Router } from "express";
import { router as authRouter } from "./auth.routes";
import { router as accountsRouter } from "./instagram-account.routes";
import { router as mediaRouter } from "./instagram-media.routes";

export const router = Router();

router.use("/auth", authRouter);
router.use("/accounts", accountsRouter);
router.use("/media", mediaRouter);
