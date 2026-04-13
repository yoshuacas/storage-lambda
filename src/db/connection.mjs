import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { DsqlSigner } from '@aws-sdk/dsql-signer';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Creates a pg.Pool configured for DSQL or standard PostgreSQL.
 *
 * DSQL mode: DSQL_ENDPOINT + REGION_NAME env vars.
 * Standard mode: DATABASE_URL or PG_HOST/PG_PORT/PG_USER/
 *   PG_PASSWORD/PG_DATABASE env vars.
 */
export function createPool(config = {}) {
  const dsqlEndpoint = config.dsqlEndpoint
    || process.env.DSQL_ENDPOINT;
  const region = config.region
    || process.env.REGION_NAME;

  if (dsqlEndpoint) {
    const signer = new DsqlSigner({
      hostname: dsqlEndpoint,
      region,
    });

    return new pg.Pool({
      host: dsqlEndpoint,
      user: 'admin',
      database: 'postgres',
      ssl: true,
      password: async () => {
        const token = await signer.getDbConnectAdminAuthToken();
        return token;
      },
    });
  }

  const connectionString = config.connectionString
    || process.env.DATABASE_URL;

  if (connectionString) {
    return new pg.Pool({ connectionString });
  }

  return new pg.Pool({
    host: config.host || process.env.PG_HOST,
    port: Number(config.port || process.env.PG_PORT || 5432),
    user: config.user || process.env.PG_USER,
    password: config.password || process.env.PG_PASSWORD,
    database: config.database || process.env.PG_DATABASE,
  });
}

/**
 * Runs the storage migration SQL against the given pool.
 * Idempotent — safe to call on every cold start.
 */
export async function runMigration(pool) {
  const sqlPath = resolve(
    __dirname, '..', '..', 'migrations', '001_storage_tables.sql'
  );
  const sql = readFileSync(sqlPath, 'utf8');
  await pool.query(sql);
}
