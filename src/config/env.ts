
import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),

  PORT: z.coerce.number().int().positive().max(65535).default(5000),

  CLIENT_URL: z.url().default("http://localhost:3000"),

  MONGODB_URI: z.string().min(1).optional(),

  MONGODB_DB_NAME: z.string().default("greenbasket"),

  BETTER_AUTH_SECRET: z.string().min(32),

  BETTER_AUTH_URL: z.url().default("http://localhost:5000"),

  GOOGLE_CLIENT_ID: z.string().optional(),

  GOOGLE_CLIENT_SECRET: z.string().optional(),
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  console.error(
    "Invalid environment configuration:",
    result.error.flatten().fieldErrors
  );

  throw new Error("Invalid environment variables");
}

export const env = result.data;
