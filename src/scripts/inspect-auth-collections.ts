import {
  connectDatabase,
  disconnectDatabase,
} from "../config/database.js";

const inspectCollections = async (): Promise<void> => {
  try {
    const db = await connectDatabase();

    const collections = await db.listCollections().toArray();

    console.log("\nGreenBasket Database Collections:");

    for (const collection of collections) {
      const name = collection.name;
      const count = await db.collection(name).countDocuments();

      console.log(`${name}: ${count} documents`);
    }
  } catch (error) {
    console.error("Collection inspection failed:", error);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
};

void inspectCollections();
