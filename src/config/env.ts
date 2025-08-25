import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().default(4000),
  FACEBOOK_APP_ID: z.string(),
  FACEBOOK_APP_SECRET: z.string(),
  APP_BASE_URL: z.string().url(),
  DATABASE_URL: z.string(),
  ENCRYPTION_KEY: z
    .string()
    .min(32, "ENCRYPTION_KEY must be at least 32 chars"),
  API_KEY: z.string().min(16, "5585dfg585f5f74f4g56gddfg558f54d5"),
});

export const env = envSchema.parse(process.env);
