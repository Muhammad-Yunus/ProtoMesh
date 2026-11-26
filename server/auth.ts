import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import { getDb, isDatabaseConfigured, ensureDatabaseSchema } from '../src/db/index.ts';
import { sessions, users } from '../src/db/schema.ts';

const scryptAsync = promisify(crypto.scrypt);

export interface AuthUser {
  id: number;
  email: string;
  displayName: string;
  avatarColor: string;
  credits: number;
  createdAt: Date;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authTokenHash?: string;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

async function resolveSession(req: Request): Promise<{ user: AuthUser; tokenHash: string } | null> {
  const rawToken = extractBearerToken(req);
  if (!rawToken || !isDatabaseConfigured()) return null;

  await ensureDatabaseSchema();
  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      avatarColor: users.avatarColor,
      credits: users.credits,
      createdAt: users.createdAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  return { user: rows[0], tokenHash };
}

export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const resolved = await resolveSession(req);
    if (resolved) {
      req.authUser = resolved.user;
      req.authTokenHash = resolved.tokenHash;
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!isDatabaseConfigured()) {
      res.status(503).json({
        error: 'Database is not configured. Please set DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, and DB_NAME in Settings > Secrets.',
      });
      return;
    }
    const resolved = await resolveSession(req);
    if (!resolved) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    req.authUser = resolved.user;
    req.authTokenHash = resolved.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}
