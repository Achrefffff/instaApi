import { PrismaClient } from "@prisma/client";
import { logger } from "./lib/logger";

export const prisma = new PrismaClient();

export async function connectDB() {
  try {
    await prisma.$connect();
    logger.info("Database connected");
  } catch (e) {
    logger.error(e, "Database connection failed");
    process.exit(1);
  }
}
