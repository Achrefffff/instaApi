import { z } from "zod";

export const mediaListQuerySchema = z.object({
  limit: z.string().optional(),
  cursor: z.string().optional(),
});

export type MediaListQuery = z.infer<typeof mediaListQuerySchema>;
