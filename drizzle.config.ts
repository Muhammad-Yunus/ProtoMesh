import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

const host = process.env.DB_HOST?.trim() || 'localhost';
const port = Number(process.env.DB_PORT?.trim() || '5432');
const user = (process.env.DB_USER || process.env.DN_USER)?.trim() || 'postgres';
const password = process.env.DB_PASSWORD || '';
const database = process.env.DB_NAME?.trim() || 'postgres';
const isLocal = host === 'localhost' || host === '127.0.0.1';
const sslSetting = process.env.DB_SSL?.trim().toLowerCase();
const ssl =
  sslSetting === 'false' || sslSetting === '0'
    ? false
    : sslSetting === 'true' || sslSetting === '1'
      ? { rejectUnauthorized: false }
      : isLocal
        ? false
        : { rejectUnauthorized: false };

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 5432,
    user,
    password,
    database,
    ssl,
  },
});
