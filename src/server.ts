
import { env } from "./config/env.js";

import {
  connectDatabase,
  getDatabase,
  getMongoClient,
  disconnectDatabase,
} from "./config/database.js";

import { createAuth } from "./config/auth.js";
import { createApp } from "./app.js";

const startServer = async (): Promise<void> => {
  try {
    // 1. Connect MongoDB
    await connectDatabase();

    // 2. Initialize Better Auth using the existing connection
    const auth = createAuth(
      getDatabase(),
      getMongoClient()
    );

    // 3. Create Express application
    const app = createApp(auth);

    // 4. Start HTTP server
    const server = app.listen(env.PORT, () => {
      console.log("================================");
      console.log("GreenBasket API Server");
      console.log(`Environment: ${env.NODE_ENV}`);
      console.log(`URL: http://localhost:${env.PORT}`);
      console.log("Database: Connected");
      console.log("Authentication: Better Auth enabled");
      console.log("Store Module: Enabled");
      console.log("================================");
    });

    let shuttingDown = false;

    const shutdown = (signal: string): void => {
      if (shuttingDown) return;

      shuttingDown = true;

      console.log(`${signal} received. Shutting down...`);

      // Force shutdown if existing requests do not finish
      const forceShutdown = setTimeout(() => {
        console.error("Graceful shutdown timed out.");
        process.exit(1);
      }, 10000);

      forceShutdown.unref();

      server.close(async (error) => {
        try {
          if (error) {
            console.error("HTTP server shutdown error:", error);
            process.exitCode = 1;
          }

          await disconnectDatabase();

          console.log("GreenBasket API shutdown completed.");
        } catch (shutdownError) {
          console.error("Shutdown error:", shutdownError);
          process.exitCode = 1;
        } finally {
          clearTimeout(forceShutdown);
        }
      });
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));

  } catch (error) {
    console.error("Application startup failed:", error);

    try {
      await disconnectDatabase();
    } catch (shutdownError) {
      console.error("Database cleanup failed:", shutdownError);
    }

    process.exitCode = 1;
  }
};

void startServer();
