
import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";

let client: MongoClient | null = null;
let database: Db | null = null;

export const connectDatabase = async (): Promise<Db> => {
  if (database) {
    return database;
  }

  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured");
  }

  const mongoClient = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: 10,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  });

  try {
    await mongoClient.connect();

    const db = mongoClient.db(env.MONGODB_DB_NAME);

    await db.command({ ping: 1 });

    client = mongoClient;
    database = db;

    console.log("MongoDB connected successfully");
    console.log(`Database: ${env.MONGODB_DB_NAME}`);

    return db;
  } catch (error) {
    await mongoClient.close();
    throw error;
  }
};

export const getDatabase = (): Db => {
  if (!database) {
    throw new Error("Database is not connected");
  }

  return database;
};

export const isDatabaseConnected = (): boolean => {
  return database !== null;
};

export const disconnectDatabase = async (): Promise<void> => {
  if (client) {
    await client.close();
    client = null;
    database = null;

    console.log("MongoDB disconnected");
  }
};
