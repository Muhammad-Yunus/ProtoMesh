import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  ensureDatabaseSchema,
  getDb,
  getPool,
  isDatabaseConfigured,
} from './src/db/index.ts';
import {
  modelComments,
  models,
  modelVersions,
  notifications,
  projects,
  sessions,
  users,
} from './src/db/schema.ts';
import {
  type AuthenticatedRequest,
  generateSessionToken,
  hashPassword,
  optionalAuth,
  requireAuth,
  verifyPassword,
} from './server/auth.ts';
import {
  analyzeComponentImage,
  isGeminiConfigured,
  reconstructCasingBlueprint,
  reconstructTechnicalDrawingSpec,
} from './server/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const AVATAR_PALETTE = ['#5c5ce6', '#f5c518', '#14b8a6', '#f97316', '#ec4899', '#3b82f6'];

function pickAvatarColor(email: string): string {
  let sum = 0;
  for (let i = 0; i < email.length; i += 1) {
    sum += email.charCodeAt(i);
  }
  return AVATAR_PALETTE[sum % AVATAR_PALETTE.length];
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Health & connectivity check
  app.get('/api/health', async (_req: Request, res: Response) => {
    const dbConfigured = isDatabaseConfigured();
    let dbConnected = false;
    let dbError: string | undefined;

    if (dbConfigured) {
      try {
        await ensureDatabaseSchema();
        await getPool().query('SELECT 1');
        dbConnected = true;
      } catch (err) {
        dbError = err instanceof Error ? err.message : 'Database connection failed';
      }
    } else {
      dbError = 'DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, and DB_NAME are not configured in Settings > Secrets.';
    }

    res.json({
      ok: true,
      dbConfigured,
      dbConnected,
      dbError,
      geminiConfigured: isGeminiConfigured(),
    });
  });

  // Middleware that guarantees DB availability for DB-backed routes
  async function requireDb(_req: Request, res: Response, next: NextFunction) {
    if (!isDatabaseConfigured()) {
      res.status(503).json({
        error: 'PostgreSQL DB_HOST, DB_USER, and DB_PASSWORD are not configured in Settings > Secrets.',
      });
      return;
    }
    try {
      await ensureDatabaseSchema();
      next();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Database connection error';
      res.status(503).json({ error: `Database unavailable: ${message}` });
    }
  }

  // ---- AUTH ROUTES ----
  app.post('/api/auth/register', requireDb, async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const displayName = String(req.body?.displayName ?? '').trim();
      const password = String(req.body?.password ?? '');

      if (!email || !email.includes('@') || email.length > 160) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (!displayName || displayName.length < 2 || displayName.length > 80) {
        res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const db = getDb();
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existing.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = await hashPassword(password);
      const avatarColor = pickAvatarColor(email);

      const [createdUser] = await db
        .insert(users)
        .values({
          email,
          displayName,
          passwordHash,
          avatarColor,
          credits: 120,
        })
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          avatarColor: users.avatarColor,
          credits: users.credits,
          createdAt: users.createdAt,
        });

      const [defaultProject] = await db
        .insert(projects)
        .values({
          userId: createdUser.id,
          name: 'Default Workspace',
          description: 'Primary 3D enclosure & component workspace',
        })
        .returning();

      await db.insert(notifications).values({
        userId: createdUser.id,
        title: 'Workspace Ready',
        message: 'Your ProtoMesh PostgreSQL workspace is active with 120 generation credits.',
      });

      const { rawToken, tokenHash } = generateSessionToken();
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14);
      await db.insert(sessions).values({
        userId: createdUser.id,
        tokenHash,
        expiresAt,
      });

      res.status(201).json({
        token: rawToken,
        user: createdUser,
        projects: [defaultProject],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Registration failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/login', requireDb, async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const db = getDb();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (rows.length === 0) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const userRow = rows[0];
      const valid = await verifyPassword(password, userRow.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const { rawToken, tokenHash } = generateSessionToken();
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14);
      await db.insert(sessions).values({
        userId: userRow.id,
        tokenHash,
        expiresAt,
      });

      const userProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.userId, userRow.id))
        .orderBy(desc(projects.createdAt));

      res.json({
        token: rawToken,
        user: {
          id: userRow.id,
          email: userRow.email,
          displayName: userRow.displayName,
          avatarColor: userRow.avatarColor,
          credits: userRow.credits,
          createdAt: userRow.createdAt,
        },
        projects: userProjects,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/logout', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      if (req.authTokenHash) {
        await db.delete(sessions).where(eq(sessions.tokenHash, req.authTokenHash));
      }
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Logout failed';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/auth/me', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.authUser!.id;
      const userProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.userId, userId))
        .orderBy(desc(projects.createdAt));

      const unreadRows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));

      res.json({
        user: req.authUser,
        projects: userProjects,
        unreadNotifications: unreadRows[0]?.count ?? 0,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load profile';
      res.status(500).json({ error: msg });
    }
  });

  // ---- PROJECT ROUTES ----
  app.get('/api/projects', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const rows = await db
        .select()
        .from(projects)
        .where(eq(projects.userId, req.authUser!.id))
        .orderBy(desc(projects.createdAt));
      res.json({ projects: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load projects' });
    }
  });

  app.post('/api/projects', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const name = String(req.body?.name ?? '').trim();
      const description = String(req.body?.description ?? '').trim();
      if (!name || name.length > 80) {
        res.status(400).json({ error: 'Project name must be 1–80 characters.' });
        return;
      }
      const db = getDb();
      const [created] = await db
        .insert(projects)
        .values({
          userId: req.authUser!.id,
          name,
          description,
        })
        .returning();
      res.status(201).json({ project: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create project' });
    }
  });

  // ---- MODEL ROUTES ----
  app.get('/api/models', requireDb, optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const scope = String(req.query.scope ?? 'workspace');
      const projectId = parsePositiveInt(req.query.projectId as string | undefined);
      const favoritesOnly = req.query.favoritesOnly === 'true';
      const topologyFilter = req.query.topology ? String(req.query.topology) : null;

      const conditions = [];
      if (req.authUser && scope === 'mine') {
        conditions.push(eq(models.userId, req.authUser.id));
      } else if (req.authUser) {
        conditions.push(or(eq(models.userId, req.authUser.id), eq(models.privacy, 'public')));
      } else {
        conditions.push(eq(models.privacy, 'public'));
      }

      if (projectId && req.authUser) {
        conditions.push(eq(models.projectId, projectId));
      }
      if (favoritesOnly) {
        conditions.push(eq(models.isFavorite, true));
      }
      if (topologyFilter === 'Triangle' || topologyFilter === 'Quad') {
        conditions.push(eq(models.topologyType, topologyFilter));
      }

      const rows = await db
        .select({
          id: models.id,
          userId: models.userId,
          projectId: models.projectId,
          title: models.title,
          sourceType: models.sourceType,
          generationMode: models.generationMode,
          topologyType: models.topologyType,
          status: models.status,
          privacy: models.privacy,
          generateInParts: models.generateInParts,
          texture8k: models.texture8k,
          isFavorite: models.isFavorite,
          sourceImageDataUrl: models.sourceImageDataUrl,
          previewImageDataUrl: models.previewImageDataUrl,
          facesCount: models.facesCount,
          verticesCount: models.verticesCount,
          edgesCount: models.edgesCount,
          isWatertight: models.isWatertight,
          dimensionsMmJson: models.dimensionsMmJson,
          materialPreset: models.materialPreset,
          shadingMode: models.shadingMode,
          roughness: models.roughness,
          metalness: models.metalness,
          generationDurationMs: models.generationDurationMs,
          exportCount: models.exportCount,
          createdAt: models.createdAt,
          updatedAt: models.updatedAt,
          authorName: users.displayName,
        })
        .from(models)
        .innerJoin(users, eq(models.userId, users.id))
        .where(and(...conditions))
        .orderBy(desc(models.createdAt))
        .limit(60);

      res.json({ models: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list models' });
    }
  });

  app.get('/api/models/:id', requireDb, optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid model ID.' });
        return;
      }
      const db = getDb();
      const rows = await db
        .select({
          model: models,
          authorName: users.displayName,
        })
        .from(models)
        .innerJoin(users, eq(models.userId, users.id))
        .where(eq(models.id, id))
        .limit(1);

      if (rows.length === 0) {
        res.status(404).json({ error: 'Model not found.' });
        return;
      }
      const { model, authorName } = rows[0];
      if (model.privacy === 'private' && (!req.authUser || req.authUser.id !== model.userId)) {
        res.status(403).json({ error: 'You do not have access to this private model.' });
        return;
      }

      res.json({ model: { ...model, authorName } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch model' });
    }
  });

  app.post('/api/models', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const body = req.body ?? {};
      const title = String(body.title ?? 'Component 3D Mesh').trim().slice(0, 120);
      const sourceType = String(body.sourceType ?? 'image_to_3d');
      const generationMode = String(body.generationMode ?? 'hd_model');
      const topologyType = body.topologyType === 'Quad' ? 'Quad' : 'Triangle';
      const privacy = body.privacy === 'private' ? 'private' : 'public';
      const generateInParts = Boolean(body.generateInParts);
      const texture8k = Boolean(body.texture8k);
      const projectId = parsePositiveInt(body.projectId ? String(body.projectId) : undefined);

      const creditCost = sourceType === 'uploaded_3d' ? 0 : generationMode === 'hd_model' ? 5 : 2;
      const db = getDb();

      const [freshUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!freshUser) {
        res.status(401).json({ error: 'Account not found.' });
        return;
      }

      if (freshUser.credits < creditCost) {
        res.status(402).json({
          error: `Insufficient credits (${freshUser.credits} available, ${creditCost} required).`,
        });
        return;
      }

      if (projectId) {
        const projRows = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
          .limit(1);
        if (projRows.length === 0) {
          res.status(403).json({ error: 'Invalid project selected.' });
          return;
        }
      }

      const [created] = await db
        .insert(models)
        .values({
          userId,
          projectId: projectId ?? null,
          title: title || 'Component 3D Mesh',
          sourceType,
          generationMode,
          topologyType,
          status: 'ready',
          privacy,
          generateInParts,
          texture8k,
          isFavorite: false,
          sourceImageDataUrl: body.sourceImageDataUrl ?? null,
          previewImageDataUrl: body.previewImageDataUrl ?? null,
          meshPayloadJson: body.meshPayloadJson,
          facesCount: Number(body.facesCount) || 0,
          verticesCount: Number(body.verticesCount) || 0,
          edgesCount: Number(body.edgesCount) || 0,
          isWatertight: Boolean(body.isWatertight ?? true),
          dimensionsMmJson: body.dimensionsMmJson ?? { x: 80, y: 40, z: 25, volumeCm3: 48 },
          materialPreset: String(body.materialPreset ?? 'original'),
          shadingMode: String(body.shadingMode ?? 'textured'),
          roughness: Number(body.roughness ?? 0.42),
          metalness: Number(body.metalness ?? 0.08),
          generationDurationMs: Number(body.generationDurationMs ?? 0),
        })
        .returning();

      await db.insert(modelVersions).values({
        modelId: created.id,
        userId,
        label: sourceType === 'uploaded_3d' ? 'Initial 3D Upload' : 'Initial 3D Reconstruction',
        topologyType: created.topologyType,
        facesCount: created.facesCount,
        verticesCount: created.verticesCount,
        snapshotJson: {
          materialPreset: created.materialPreset,
          shadingMode: created.shadingMode,
          roughness: created.roughness,
          metalness: created.metalness,
          topologyType: created.topologyType,
        },
      });

      const updatedCredits = freshUser.credits - creditCost;
      if (creditCost > 0) {
        await db
          .update(users)
          .set({ credits: updatedCredits })
          .where(eq(users.id, userId));
      }

      await db.insert(notifications).values({
        userId,
        title: sourceType === 'uploaded_3d' ? '3D Asset Imported' : '3D Mesh Generated',
        message: `"${created.title}" (${created.facesCount.toLocaleString()} faces) saved to workspace.`,
      });

      res.status(201).json({
        model: { ...created, authorName: freshUser.displayName },
        credits: updatedCredits,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save model' });
    }
  });

  app.patch('/api/models/:id', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid model ID.' });
        return;
      }

      const db = getDb();
      const existing = await db
        .select()
        .from(models)
        .where(and(eq(models.id, id), eq(models.userId, req.authUser!.id)))
        .limit(1);

      if (existing.length === 0) {
        res.status(404).json({ error: 'Model not found or access denied.' });
        return;
      }
      const prev = existing[0];
      const body = req.body ?? {};

      const updates = {
        title: body.title !== undefined ? String(body.title).trim().slice(0, 120) : prev.title,
        privacy:
          body.privacy === 'private' || body.privacy === 'public' ? body.privacy : prev.privacy,
        isFavorite: body.isFavorite !== undefined ? Boolean(body.isFavorite) : prev.isFavorite,
        materialPreset:
          body.materialPreset !== undefined ? String(body.materialPreset) : prev.materialPreset,
        shadingMode:
          body.shadingMode !== undefined ? String(body.shadingMode) : prev.shadingMode,
        roughness: body.roughness !== undefined ? Number(body.roughness) : prev.roughness,
        metalness: body.metalness !== undefined ? Number(body.metalness) : prev.metalness,
        topologyType:
          body.topologyType === 'Quad' || body.topologyType === 'Triangle'
            ? body.topologyType
            : prev.topologyType,
        facesCount: body.facesCount !== undefined ? Number(body.facesCount) : prev.facesCount,
        verticesCount:
          body.verticesCount !== undefined ? Number(body.verticesCount) : prev.verticesCount,
        edgesCount: body.edgesCount !== undefined ? Number(body.edgesCount) : prev.edgesCount,
        previewImageDataUrl:
          body.previewImageDataUrl !== undefined
            ? body.previewImageDataUrl
            : prev.previewImageDataUrl,
        meshPayloadJson:
          body.meshPayloadJson !== undefined ? body.meshPayloadJson : prev.meshPayloadJson,
        updatedAt: new Date(),
      };

      const [updated] = await db
        .update(models)
        .set(updates)
        .where(and(eq(models.id, id), eq(models.userId, req.authUser!.id)))
        .returning();

      if (body.saveVersionLabel) {
        await db.insert(modelVersions).values({
          modelId: updated.id,
          userId: req.authUser!.id,
          label: String(body.saveVersionLabel).slice(0, 100),
          topologyType: updated.topologyType,
          facesCount: updated.facesCount,
          verticesCount: updated.verticesCount,
          snapshotJson: {
            materialPreset: updated.materialPreset,
            shadingMode: updated.shadingMode,
            roughness: updated.roughness,
            metalness: updated.metalness,
            topologyType: updated.topologyType,
          },
        });
      }

      res.json({ model: { ...updated, authorName: req.authUser!.displayName } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update model' });
    }
  });

  app.post('/api/models/:id/export', requireDb, optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid model ID.' });
        return;
      }
      const format = String(req.body?.format ?? 'glb').toUpperCase();
      const db = getDb();

      const rows = await db.select().from(models).where(eq(models.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Model not found.' });
        return;
      }
      const model = rows[0];
      if (model.privacy === 'private' && (!req.authUser || req.authUser.id !== model.userId)) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }

      const [updated] = await db
        .update(models)
        .set({ exportCount: model.exportCount + 1, updatedAt: new Date() })
        .where(eq(models.id, id))
        .returning();

      if (req.authUser) {
        await db.insert(notifications).values({
          userId: req.authUser.id,
          title: `Exported ${format}`,
          message: `"${model.title}" exported as ${format} (${model.facesCount.toLocaleString()} faces).`,
        });
      }

      res.json({ exportCount: updated.exportCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export tracking failed' });
    }
  });

  app.delete('/api/models/:id', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid model ID.' });
        return;
      }
      const db = getDb();
      const deleted = await db
        .delete(models)
        .where(and(eq(models.id, id), eq(models.userId, req.authUser!.id)))
        .returning({ id: models.id });

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Model not found or access denied.' });
        return;
      }
      res.json({ ok: true, id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete model' });
    }
  });

  app.post('/api/models/batch-delete', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0)
        : [];
      if (ids.length === 0) {
        res.status(400).json({ error: 'No model IDs provided.' });
        return;
      }
      const db = getDb();
      const deleted = await db
        .delete(models)
        .where(and(inArray(models.id, ids), eq(models.userId, req.authUser!.id)))
        .returning({ id: models.id });

      res.json({ ok: true, deletedIds: deleted.map((d) => d.id) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Batch delete failed' });
    }
  });

  // ---- VERSIONS & COMMENTS ----
  app.get('/api/models/:id/versions', requireDb, optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid model ID.' });
        return;
      }
      const db = getDb();
      const [m] = await db.select().from(models).where(eq(models.id, id)).limit(1);
      if (!m) {
        res.status(404).json({ error: 'Model not found.' });
        return;
      }
      if (m.privacy === 'private' && (!req.authUser || req.authUser.id !== m.userId)) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }
      const rows = await db
        .select()
        .from(modelVersions)
        .where(eq(modelVersions.modelId, id))
        .orderBy(desc(modelVersions.createdAt));
      res.json({ versions: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load versions' });
    }
  });

  app.get('/api/models/:id/comments', requireDb, optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid model ID.' });
        return;
      }
      const db = getDb();
      const [m] = await db.select().from(models).where(eq(models.id, id)).limit(1);
      if (!m) {
        res.status(404).json({ error: 'Model not found.' });
        return;
      }
      if (m.privacy === 'private' && (!req.authUser || req.authUser.id !== m.userId)) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }
      const rows = await db
        .select({
          id: modelComments.id,
          modelId: modelComments.modelId,
          body: modelComments.body,
          createdAt: modelComments.createdAt,
          authorName: users.displayName,
          avatarColor: users.avatarColor,
        })
        .from(modelComments)
        .innerJoin(users, eq(modelComments.userId, users.id))
        .where(eq(modelComments.modelId, id))
        .orderBy(desc(modelComments.createdAt));
      res.json({ comments: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load comments' });
    }
  });

  app.post('/api/models/:id/comments', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      const body = String(req.body?.body ?? '').trim();
      if (!id || !body || body.length > 500) {
        res.status(400).json({ error: 'Comment must be 1–500 characters.' });
        return;
      }
      const db = getDb();
      const [m] = await db.select().from(models).where(eq(models.id, id)).limit(1);
      if (!m) {
        res.status(404).json({ error: 'Model not found.' });
        return;
      }
      if (m.privacy === 'private' && m.userId !== req.authUser!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }

      const [created] = await db
        .insert(modelComments)
        .values({
          modelId: id,
          userId: req.authUser!.id,
          body,
        })
        .returning();

      res.status(201).json({
        comment: {
          ...created,
          authorName: req.authUser!.displayName,
          avatarColor: req.authUser!.avatarColor,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to post comment' });
    }
  });

  // ---- NOTIFICATIONS ----
  app.get('/api/notifications', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, req.authUser!.id))
        .orderBy(desc(notifications.createdAt))
        .limit(20);
      res.json({ notifications: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load notifications' });
    }
  });

  app.patch('/api/notifications/read', requireDb, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.userId, req.authUser!.id));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to mark notifications read' });
    }
  });

  // ---- OPTIONAL GEMINI 2D STRUCTURAL ANALYSIS & 3D CASING RECONSTRUCTION ----
  app.post('/api/ai/analyze-image', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const dataUrl = String(req.body?.imageDataUrl ?? '');
      const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        res.status(400).json({ error: 'Invalid image data URL.' });
        return;
      }
      if (!isGeminiConfigured()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }
      const analysis = await analyzeComponentImage(match[2], match[1]);
      res.json({ analysis });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI analysis failed' });
    }
  });

  app.post('/api/ai/reconstruct-casing', async (req: Request, res: Response) => {
    try {
      const dataUrl = String(req.body?.imageDataUrl ?? '');
      const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        res.status(400).json({ error: 'Invalid image data URL.' });
        return;
      }
      if (!isGeminiConfigured()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }
      const blueprint = await reconstructCasingBlueprint(match[2], match[1]);
      res.json({ blueprint });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Casing blueprint extraction failed',
      });
    }
  });

  app.post('/api/ai/reconstruct-technical', async (req: Request, res: Response) => {
    try {
      const dataUrl = String(req.body?.imageDataUrl ?? '');
      const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        res.status(400).json({ error: 'Invalid image data URL.' });
        return;
      }
      if (!isGeminiConfigured()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }
      const spec = await reconstructTechnicalDrawingSpec(match[2], match[1]);
      res.json({ spec });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Technical drawing extraction failed',
      });
    }
  });

  // Ensure unmatched /api/* requests and Express errors return JSON rather than SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith('/api')) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message = err instanceof Error ? err.message : 'Internal server error';
      res.status(status).json({ error: message });
      return;
    }
    next(err);
  });

  // Vite middleware in dev, static serving in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ProtoMesh server listening on http://0.0.0.0:${port}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start ProtoMesh server:', err);
  process.exit(1);
});
