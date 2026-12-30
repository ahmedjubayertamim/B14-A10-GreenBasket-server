
import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";

let client: MongoClient | null = null;
let database: Db | null = null;
let connectingPromise: Promise<Db> | null = null;
let indexesInitialized = false;

/**
 * Validates existing category data before creating the unique slug index so
 * legacy duplicate or missing slugs do not abort application startup.
 * This check is read-only; it never modifies database records.
 */
const ensureUniqueCategorySlugIndex = async (db: Db): Promise<void> => {
  const collection = db.collection("categories");

  // Some repository unit tests provide a createIndex-only collection mock.
  if (
    typeof collection.countDocuments === "function" &&
    typeof collection.aggregate === "function"
  ) {
    const invalidSlugCount = await collection.countDocuments({
      $or: [
        { slug: { $exists: false } },
        { slug: null },
        { slug: "" },
        { slug: { $not: { $type: "string" } } },
      ],
    });

    if (invalidSlugCount > 0) {
      console.warn(
        `Skipping unique_category_slug index: ${invalidSlugCount} category document(s) have missing or invalid slugs. Remediate the data before enabling this index.`
      );
      return;
    }

    const duplicates = await collection
      .aggregate<{ _id: string; count: number }>([
        { $group: { _id: "$slug", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 },
      ])
      .toArray();

    if (duplicates.length > 0) {
      console.warn(
        `Skipping unique_category_slug index: duplicate category slug "${duplicates[0]._id}" found. Remediate the data before enabling this index.`
      );
      return;
    }
  }

  try {
    await collection.createIndex(
      { slug: 1 },
      {
        unique: true,
        name: "unique_category_slug",
      }
    );
  } catch (error) {
    // Guard the narrow window where duplicate data is written after validation.
    if ((error as { code?: unknown })?.code === 11000) {
      console.warn(
        "Skipping unique_category_slug index: duplicate category slugs were written before index creation. Remediate the data before enabling this index."
      );
      return;
    }

    throw error;
  }
};

export const initializeIndexes = async (db: Db): Promise<void> => {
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

  // Users / Customers: optimize admin customer status filtering & listing
  await db.collection("user").createIndex(
    { role: 1, banned: 1, createdAt: -1 },
    {
      name: "user_role_banned_createdAt_idx",
    }
  );

  // Customer profiles: optimize address lookup by addressId
  await db.collection("customer_profiles").createIndex(
    { "addresses.id": 1 },
    {
      name: "customer_profile_address_id_idx",
    }
  );

  // Categories: prevent duplicate slugs (after read-only data validation)
  // and optimize status filtering
  await ensureUniqueCategorySlugIndex(db);

  await db.collection("categories").createIndex(
    { status: 1, createdAt: -1 },
    {
      name: "category_status_createdAt_idx",
    }
  );

  // Category reference guards: supports reconciliation and diagnostics.
  // `_id` is unique by default (one guard per category id).
  await db.collection("category_guards").createIndex(
    { state: 1 },
    {
      name: "category_guard_state_idx",
    }
  );

  // Products: prevent duplicate slugs and SKUs
  await db.collection("products").createIndex(
    { slug: 1 },
    {
      unique: true,
      name: "unique_product_slug",
    }
  );

  await db.collection("products").createIndex(
    { sku: 1 },
    {
      unique: true,
      name: "unique_product_sku",
    }
  );

  // Products: optimize category/status filtering and newest-first listings
  await db.collection("products").createIndex(
    { categoryId: 1, status: 1 },
    {
      name: "product_category_status_idx",
    }
  );

  await db.collection("products").createIndex(
    { status: 1, createdAt: -1 },
    {
      name: "product_status_createdAt_idx",
    }
  );

  // Store Products: enforce one assignment per store + product pair
  await db.collection("store_products").createIndex(
    { storeId: 1, productId: 1 },
    {
      unique: true,
      name: "unique_store_product",
    }
  );

  // Store Products: optimize store-scoped filtering, pricing, and listing
  await db.collection("store_products").createIndex(
    { storeId: 1, availability: 1 },
    {
      name: "store_product_store_availability_idx",
    }
  );

  await db.collection("store_products").createIndex(
    { storeId: 1, isFeatured: 1 },
    {
      name: "store_product_store_featured_idx",
    }
  );

  await db.collection("store_products").createIndex(
    { productId: 1 },
    {
      name: "store_product_productId_idx",
    }
  );

  await db.collection("store_products").createIndex(
    { storeId: 1, sellingPrice: 1 },
    {
      name: "store_product_store_sellingPrice_idx",
    }
  );

  await db.collection("store_products").createIndex(
    { storeId: 1, createdAt: -1 },
    {
      name: "store_product_store_createdAt_idx",
    }
  );

  // Carts: one cart per customer (_id = customerId), optimize item lookups
  await db.collection("carts").createIndex(
    { "items.storeId": 1, "items.productId": 1 },
    {
      name: "cart_items_store_product_idx",
    }
  );

  // Orders: enforce idempotency and unique order numbers
  await db.collection("orders").createIndex(
    { customerId: 1, idempotencyKey: 1 },
    {
      unique: true,
      name: "unique_customer_order_idempotency",
    }
  );

  await db.collection("orders").createIndex(
    { orderNumber: 1 },
    {
      unique: true,
      name: "unique_order_number",
    }
  );

  // Orders: optimize customer history, store-scoped listing, and admin filters
  await db.collection("orders").createIndex(
    { customerId: 1, createdAt: -1 },
    {
      name: "order_customer_createdAt_idx",
    }
  );

  await db.collection("orders").createIndex(
    { "storeOrders.storeId": 1, createdAt: -1 },
    {
      name: "order_store_createdAt_idx",
    }
  );

  await db.collection("orders").createIndex(
    { status: 1, createdAt: -1 },
    {
      name: "order_status_createdAt_idx",
    }
  );

  // Payments: prevent duplicate transaction IDs and optimize order/customer lookups
  await db.collection("payments").createIndex(
    { transactionId: 1 },
    {
      unique: true,
      name: "unique_payment_transaction_id",
    }
  );

  await db.collection("payments").createIndex(
    { orderId: 1, createdAt: -1 },
    {
      name: "payment_order_createdAt_idx",
    }
  );

  await db.collection("payments").createIndex(
    { customerId: 1, createdAt: -1 },
    {
      name: "payment_customer_createdAt_idx",
    }
  );

  console.log("Database indexes initialized");
};

export const connectDatabase = async (): Promise<Db> => {
  if (database) {
    return database;
  }

  // Deduplicate concurrent cold-start calls so serverless instances open at most one pool.
  if (connectingPromise) {
    return connectingPromise;
  }

  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured");
  }

  const mongoClient = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: 5,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  });

  connectingPromise = (async () => {
    try {
      await mongoClient.connect();

      const db = mongoClient.db(env.MONGODB_DB_NAME);

      await db.command({ ping: 1 });

      // Read-only topology diagnostic. The guard architecture uses
      // single-document atomic updates and works on both standalone and replica
      // set deployments; transactions are neither required nor assumed.
      try {
        const hello = await db.command({ hello: 1 });
        console.log(
          `MongoDB topology: ${hello.setName ? `replica set "${hello.setName}"` : "standalone"}`
        );
      } catch {
        console.log("MongoDB topology: unavailable (continuing without transactions)");
      }

      // Initialize indexes once per runtime instance before accepting API requests.
      if (!indexesInitialized) {
        await initializeIndexes(db);
        indexesInitialized = true;
      }

      client = mongoClient;
      database = db;

      console.log("MongoDB connected successfully");
      console.log(`Database: ${env.MONGODB_DB_NAME}`);

      return db;
    } catch (error) {
      await mongoClient.close().catch(() => {});
      throw error;
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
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
    connectingPromise = null;
    indexesInitialized = false;

    console.log("MongoDB disconnected");
  }
};

export const getMongoClient = (): MongoClient => {
  if (!client) {
    throw new Error("MongoDB client is not connected");
  }

  return client;
};
