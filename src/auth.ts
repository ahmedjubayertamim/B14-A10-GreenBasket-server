import { MongoClient } from "mongodb";

import { env } from "./config/env.js";
import { createAuth } from "./config/auth.js";

if (!env.MONGODB_URI) {
  throw new Error("MONGODB_URI is not configured");
}

const mongoClient = new MongoClient(env.MONGODB_URI);

const database = mongoClient.db(env.MONGODB_DB_NAME);

export const auth = createAuth(database, mongoClient);

export default auth;
