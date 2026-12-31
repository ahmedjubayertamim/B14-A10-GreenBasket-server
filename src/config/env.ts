
import "dotenv/config";
import { z } from "zod";

const normalizeOrigin = (url: string): string => url.replace(/\/+$/, "");

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),

  PORT: z.coerce.number().int().positive().max(65535).default(5000),

  CLIENT_URL: z
    .url()
    .default("http://localhost:3000")
    .transform(normalizeOrigin),

  MONGODB_URI: z.string().min(1).optional(),

  MONGODB_DB_NAME: z.string().default("greenbasket"),

  BETTER_AUTH_SECRET: z.string().min(32),

  BETTER_AUTH_URL: z
    .url()
    .default("http://localhost:5000")
    .transform(normalizeOrigin),

  GOOGLE_CLIENT_ID: z.string().min(1).optional(),

  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),

  SMTP_HOST: z.string().min(1).optional(),

  SMTP_PORT: z.coerce.number().int().positive().max(65535).default(587),

  SMTP_USER: z.string().min(1).optional(),

  SMTP_PASSWORD: z.string().min(1).optional(),

  SMTP_FROM: z.string().min(1).optional(),

  SMTP_SECURE: z
    .preprocess(
      (value) => {
        if (typeof value === "boolean") return value;
        if (typeof value === "string") {
          const normalized = value.trim().toLowerCase();
          if (normalized === "true" || normalized === "1") return true;
          if (normalized === "false" || normalized === "0" || normalized === "") {
            return false;
          }
        }
        return value;
      },
      z.boolean()
    )
    .default(false),

  IMGBB_API_KEY: z.string().min(1).optional(),

  SSLCOMMERZ_STORE_ID: z.string().min(1).optional(),

  SSLCOMMERZ_STORE_PASSWORD: z.string().min(1).optional(),

  SSLCOMMERZ_IS_LIVE: z
    .preprocess(
      (value) => {
        if (typeof value === "boolean") return value;
        if (typeof value === "string") {
          const normalized = value.trim().toLowerCase();
          if (normalized === "true" || normalized === "1") return true;
          if (normalized === "false" || normalized === "0" || normalized === "") {
            return false;
          }
        }
        return value;
      },
      z.boolean()
    )
    .default(false),

  SSLCOMMERZ_SUCCESS_URL: z.url().optional(),

  SSLCOMMERZ_FAIL_URL: z.url().optional(),

  SSLCOMMERZ_CANCEL_URL: z.url().optional(),

  SSLCOMMERZ_IPN_URL: z.url().optional(),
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
