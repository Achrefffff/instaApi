import { env } from "./config/env";
import { logger } from "./lib/logger";
import { connectDB } from "./prisma";
import { createApp } from "./app";

async function bootstrap() {
  await connectDB();
  const app = createApp();

  app.listen(env.PORT, () => logger.info({ port: env.PORT }, "API listening"));
}

bootstrap();
