import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from '@aws-sdk/client-secrets-manager';
import { MongoClient, type Db } from 'mongodb';

/**
 * Module-scoped connection. Each Lambda execution environment (warm
 * container) gets ONE MongoClient that's shared across invocations.
 * Cold starts pay for the secret fetch + connect; warms reuse.
 */
let cachedClient: MongoClient | null = null;
let cachedDb: Db | null = null;
let connectPromise: Promise<MongoClient> | null = null;

// SDK client is also module-scoped — same caching benefit.
const sm = new SecretsManagerClient({});

const fetchConnectionString = async (): Promise<string> => {
  const secretArn = process.env.MONGO_SECRET_ARN;
  if (!secretArn) {
    throw new Error('MONGO_SECRET_ARN env var is not set');
  }
  const resp = await sm.send(new GetSecretValueCommand({ SecretId: secretArn }));
  if (!resp.SecretString) {
    throw new Error(`Secret ${secretArn} has no SecretString value`);
  }
  const parsed = JSON.parse(resp.SecretString) as {
    connectionString?: string;
  };
  if (!parsed.connectionString || parsed.connectionString === 'REPLACE_ME') {
    throw new Error(
      `Secret ${secretArn}: connectionString is still the placeholder. ` +
        'Set the real Atlas SRV string in the AWS Console first.',
    );
  }
  return parsed.connectionString;
};

export const getDb = async (): Promise<Db> => {
  if (cachedDb) return cachedDb;
  if (!connectPromise) {
    connectPromise = (async () => {
      const uri = await fetchConnectionString();
      const client = new MongoClient(uri, {
        // Lambda invocations are single-threaded — a small pool is
        // plenty. Each Lambda container gets its own pool.
        maxPoolSize: 5,
        // Fail fast on cold start if Atlas is unreachable. Default 30s
        // would burn most of the 10s Lambda timeout.
        serverSelectionTimeoutMS: 5000,
      });
      await client.connect();
      cachedClient = client;
      return client;
    })();
  }
  const client = await connectPromise;
  // Default db is read from the SRV connection string's path component.
  cachedDb = client.db();
  return cachedDb;
};

/**
 * Force-close the cached connection. Useful in tests; never call from
 * production code — let the Lambda runtime tear it down at container
 * shutdown.
 */
export const closeDb = async (): Promise<void> => {
  if (cachedClient) await cachedClient.close();
  cachedClient = null;
  cachedDb = null;
  connectPromise = null;
};
