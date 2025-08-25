import swaggerJSDoc from "swagger-jsdoc";
import swaggerUi from "swagger-ui-express";

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Insta API",
      version: "1.0.0",
      description: "API to onboard Instagram Business accounts and fetch media",
    },
    servers: [{ url: "http://localhost:4000/api" }],
  },
  apis: ["./src/routes/*.ts", "./src/controllers/*.ts"],
});

export function setupSwagger(app: any) {
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));
}
