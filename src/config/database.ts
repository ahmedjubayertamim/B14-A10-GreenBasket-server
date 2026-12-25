
import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";

let client: MongoClient | null = null;
let database: Db | null = null;

const initializeIndexes = async (db: Db): Promise<void> => {
  // Stores: prevent duplicate slugs
  await db.collection("stores").createIndex(
    { slug: 1 },
    {
      unique: true,
      name: "unique_store_slug",
    }
  );

  // Stores: optimize status filtering sorted by newest first
  await db.collection("stores").createIndex(
    { status: 1, createdAt: -1 },
    {
      name: "store_status_createdAt_idx",
    }
  );

  // Users / Store Managers: optimize store assignment counts & filtering
  await db.collection("user").createIndex(
    { role: 1, storeId: 1 },
    {
      name: "user_role_storeId_idx",
    }
  );

  // Users / Store Managers: optimize role-scoped listing sorted by newest first
  await db.collection("user").createIndex(
    { role: 1, createdAt: -1 },
    {
      name: "user_role_createdAt_idx",
    }
  );

  console.log("Database indexes initialized");
};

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

    // Initialize indexes before accepting API requests
    await initializeIndexes(db);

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

export const getMongoClient = (): MongoClient => {
  if (!client) {
    throw new Error("MongoDB client is not connected");
  }

  return client;
};
