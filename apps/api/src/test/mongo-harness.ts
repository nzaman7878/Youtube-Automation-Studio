import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { database } from '../database/connection.js';

export interface TestMongoHandle {
  uri: string;
  server: MongoMemoryServer;
  clearCollections: () => Promise<void>;
  stop: () => Promise<void>;
}

const WORKSPACE_MONGOMS_CACHE_DIR = path.resolve(
  import.meta.dirname,
  '../../../../node_modules/.cache/mongodb-memory-server',
);

/**
 * Starts an isolated in-memory MongoDB instance and connects the API `DatabaseConnection` singleton.
 */
export async function startTestMongo(): Promise<TestMongoHandle> {
  const server = await MongoMemoryServer.create({
    binary: {
      downloadDir: WORKSPACE_MONGOMS_CACHE_DIR,
    },
  });
  const uri = server.getUri();
  await database.connect(uri);

  return {
    uri,
    server,
    clearCollections: async () => {
      const collections = mongoose.connection.collections;
      await Promise.all(
        Object.values(collections).map((collection) => collection.deleteMany({})),
      );
    },
    stop: async () => {
      await database.disconnect();
      await server.stop();
    },
  };
}
