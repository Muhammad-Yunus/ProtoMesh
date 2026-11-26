import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

let poolInstance: Pool | null = null;
let dbInstance: NodePgDatabase<typeof schema> | null = null;
let schemaInitialized = false;

function buildPoolConfig(): PoolConfig | null {
  const host = process.env.DB_HOST?.trim();
  const user = (process.env.DB_USER || process.env.DN_USER)?.trim();
  const password = process.env.DB_PASSWORD;
  const database = process.env.DB_NAME?.trim() || 'postgres';
  const port = Number(process.env.DB_PORT?.trim() || '5432');

  if (!host || !user || !password) {
    return null;
  }

  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const sslSetting = process.env.DB_SSL?.trim().toLowerCase();
  const useSsl =
    sslSetting === 'false' || sslSetting === '0'
      ? false
      : sslSetting === 'true' || sslSetting === '1'
        ? { rejectUnauthorized: false }
        : isLocal
          ? false
          : { rejectUnauthorized: false };

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 5432,
    user,
    password,
    database,
    ssl: useSsl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
}

export function isDatabaseConfigured(): boolean {
  return buildPoolConfig() !== null;
}

export function getPool(): Pool {
  if (poolInstance) return poolInstance;
  const config = buildPoolConfig();
  if (!config) {
    throw new Error('DB_HOST, DB_USER, and DB_PASSWORD are not configured in server environment');
  }
  poolInstance = new Pool(config);
  return poolInstance;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export async function ensureDatabaseSchema(): Promise<void> {
  if (schemaInitialized) return;
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#5c5ce6',
      credits INTEGER NOT NULL DEFAULT 120,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS projects (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS models (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'image_to_3d',
      generation_mode TEXT NOT NULL DEFAULT 'hd_model',
      topology_type TEXT NOT NULL DEFAULT 'Triangle',
      status TEXT NOT NULL DEFAULT 'ready',
      privacy TEXT NOT NULL DEFAULT 'public',
      generate_in_parts BOOLEAN NOT NULL DEFAULT FALSE,
      texture_8k BOOLEAN NOT NULL DEFAULT FALSE,
      is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
      source_image_data_url TEXT,
      preview_image_data_url TEXT,
      mesh_payload_json JSONB NOT NULL,
      faces_count INTEGER NOT NULL DEFAULT 0,
      vertices_count INTEGER NOT NULL DEFAULT 0,
      edges_count INTEGER NOT NULL DEFAULT 0,
      is_watertight BOOLEAN NOT NULL DEFAULT TRUE,
      dimensions_mm_json JSONB NOT NULL,
      material_preset TEXT NOT NULL DEFAULT 'original',
      shading_mode TEXT NOT NULL DEFAULT 'textured',
      roughness DOUBLE PRECISION NOT NULL DEFAULT 0.42,
      metalness DOUBLE PRECISION NOT NULL DEFAULT 0.08,
      generation_duration_ms INTEGER NOT NULL DEFAULT 0,
      export_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS model_versions (
      id SERIAL PRIMARY KEY,
      model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      topology_type TEXT NOT NULL,
      faces_count INTEGER NOT NULL,
      vertices_count INTEGER NOT NULL,
      snapshot_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS model_comments (
      id SERIAL PRIMARY KEY,
      model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  schemaInitialized = true;
}
