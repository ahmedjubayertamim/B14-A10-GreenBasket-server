
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { admin } from "better-auth/plugins";

import type { Db, MongoClient } from "mongodb";

import { env } from "./env.js";

import {
  ac,
  adminRole,
  storeManagerRole,
  customerRole,
} from "./permissions.js";
import { sendPasswordResetEmail } from "../utils/mailer.js";

export const createAuth = (db: Db, client: MongoClient) => {
  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const googleEnabled = Boolean(googleClientId && googleClientSecret);
  const isCrossOriginProd =
    env.NODE_ENV === "production" ||
    process.env.VERCEL === "1" ||
    env.BETTER_AUTH_URL.startsWith("https://");

  return betterAuth({
    database: mongodbAdapter(db, {
      client,
    }),

    secret: env.BETTER_AUTH_SECRET,

    baseURL: env.BETTER_AUTH_URL,

    trustedOrigins: [env.CLIENT_URL],

    advanced: {
      // Cross-origin Vercel deployments (*.vercel.app is on the Public Suffix
      // List) require SameSite=None + Secure + HttpOnly cookies over HTTPS
      // so credentialed browser requests and page refreshes preserve sessions.
      useSecureCookies: isCrossOriginProd,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: isCrossOriginProd,
        sameSite: isCrossOriginProd ? "none" : "lax",
      },
    },

    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
      },
    },

    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/request-password-reset": {
          window: 15 * 60,
          max: 5,
        },
        "/reset-password": {
          window: 15 * 60,
          max: 10,
        },
      },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 60 * 60, // 1 hour, single-use token
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url }) {
        // Never log the reset token or URL. Send via configured SMTP provider.
        await sendPasswordResetEmail(user.email, url);
      },
    },

    ...(googleEnabled
      ? {
          socialProviders: {
            google: {
              clientId: googleClientId!,
              clientSecret: googleClientSecret!,
              // Do not request offline access unless refresh tokens are required.
              prompt: "select_account",
            },
          },
        }
      : {}),

    user: {
      additionalFields: {
        storeId: {
          type: "string",
          required: false,
          input: false,
        },
        approvalStatus: {
          type: "string",
          required: false,
          input: false,
        },
      },
    },

    plugins: [
      admin({
        ac,

        roles: {
          admin: adminRole,
          store_manager: storeManagerRole,
          customer: customerRole,
        },

        defaultRole: "customer",
        adminRoles: ["admin"],
      }),
    ],
  });
};
