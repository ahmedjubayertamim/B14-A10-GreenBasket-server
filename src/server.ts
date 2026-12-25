
import app from "./app.js";
import { env } from "./config/env.js";

const server = app.listen(env.PORT, () => {
  console.log("================================");
  console.log("GreenBasket API Server");
  console.log(`Environment: ${env.NODE_ENV}`);
  console.log(`URL: http://localhost:${env.PORT}`);
  console.log("================================");
});

server.on("error", (error) => {
  console.error("Server startup failed:", error);
  process.exit(1);
});

const shutdown = (signal: string) => {
  console.log(`${signal} received. Shutting down...`);

  server.close((error) => {
    if (error) {
      console.error(error);
      process.exit(1);
    }

    process.exit(0);
  });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
