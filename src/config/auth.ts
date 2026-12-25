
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

export const createAuth = (db: Db, client: MongoClient) => {
  return betterAuth({
    database: mongodbAdapter(db, {
      client,
    }),

    secret: env.BETTER_AUTH_SECRET,

    baseURL: env.BETTER_AUTH_URL,

    trustedOrigins: [env.CLIENT_URL],

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },

    user: {
      additionalFields: {
        storeId: {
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
