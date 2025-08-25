import { Router } from "express";
import {
  listMedia,
  proxyImage,
} from "../controllers/instagram-media.controller";
import { authApiKey } from "../middlewares/authApiKey";

export const router = Router();

router.get("/:igUserId", authApiKey, listMedia);
// Image proxy is public to allow <img src="/api/media/:igUserId/:mediaId/image"> from browsers
router.get("/:igUserId/:mediaId/image", proxyImage);
