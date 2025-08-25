import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { router as apiRouter } from "./routes";
import { setupSwagger } from "./swagger";

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use(morgan("tiny"));
  app.get("/health", (_req, res) =>
    res.json({ ok: true, uptime: process.uptime() })
  );
  app.use("/api", apiRouter);
  // Swagger UI
  setupSwagger(app);
  return app;
}
