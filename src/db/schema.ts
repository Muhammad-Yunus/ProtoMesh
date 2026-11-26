import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
} from 'drizzle-orm/pg-core';

export interface DimensionsMm {
  x: number;
  y: number;
  z: number;
  volumeCm3: number;
}

export interface CasingTierSpec {
  name: string;
  widthRatio: number;
  depthRatio: number;
  heightRatio: number;
  offsetX: number;
  offsetZ: number;
  cornerRadius: number;
  bevelSize: number;
  topRecess?: boolean;
  topRecessDepth?: number;
  colorHex?: string;
}

export interface CasingCutoutSpec {
  name: string;
  face: 'front' | 'back' | 'left' | 'right' | 'top';
  tierIndex: number;
  u: number;
  v: number;
  widthRatio: number;
  heightRatio: number;
  depthRatio: number;
  innerColorHex: string;
  hasRim?: boolean;
}

export interface CasingHoleArraySpec {
  name: string;
  face: 'top' | 'front' | 'back' | 'left' | 'right';
  tierIndex: number;
  rows: number;
  cols: number;
  uSpan: number;
  vSpan: number;
  vOffset: number;
  holeRadiusRatio: number;
  holeColorHex: string;
}

export interface CasingAccentPartSpec {
  name: string;
  kind: 'din_clip' | 'side_latch' | 'mounting_flange' | 'rubber_foot';
  face: 'front' | 'back' | 'left' | 'right' | 'bottom';
  colorHex: string;
  u: number;
  v: number;
  sizeRatio: number;
}

export interface CasingBlueprint {
  title: string;
  category:
    | 'din_enclosure'
    | 'stepped_enclosure'
    | 'flanged_box'
    | 'device_housing'
    | 'general_casing';
  overallProportions: {
    width: number;
    height: number;
    depth: number;
  };
  bodyColorHex: string;
  interiorColorHex: string;
  accentColorHex: string;
  roughness: number;
  metalness: number;
  hasDinRailChannel: boolean;
  hasCornerPillars?: boolean;
  tiers: CasingTierSpec[];
  cutouts: CasingCutoutSpec[];
  holeArrays: CasingHoleArraySpec[];
  accentParts: CasingAccentPartSpec[];
}

export interface TechnicalProtrusionSpec {
  name: string;
  kind:
    | 'button_cylinder'
    | 'button_rect'
    | 'strap_loop'
    | 'mounting_ear'
    | 'boss_pillar'
    | 'embossed_badge'
    | 'din_clip';
  face: 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back';
  partTarget: 'top_cover' | 'bottom_base';
  widthMm: number;
  depthMm: number;
  heightMm: number;
  offsetXMm: number;
  offsetYMm: number;
  offsetZMm: number;
  slotHoleWidthMm?: number;
  slotHoleDepthMm?: number;
  cornerRadiusMm?: number;
  colorHex?: string;
}

export interface TechnicalCutoutSpec {
  name: string;
  shape: 'circle' | 'rounded_rect' | 'slot';
  face: 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back';
  partTarget: 'top_cover' | 'bottom_base';
  widthMm: number;
  heightMm: number;
  depthMm: number;
  offsetXMm: number;
  offsetYMm: number;
  offsetZMm: number;
  cornerRadiusMm?: number;
  isThroughHole?: boolean;
}

export interface TechnicalEmbossedLabelSpec {
  lines: string[];
  widthMm: number;
  depthMm: number;
  heightMm: number;
  offsetXMm: number;
  offsetZMm: number;
  hasFlagOrEmblem?: boolean;
  emblemTopColorHex?: string;
  emblemBottomColorHex?: string;
}

export interface TechnicalDrawingSpec {
  isTechnicalDrawing: boolean;
  rejectionReason?: string;
  title: string;
  materialSpec: string;
  assemblyMode: 'two_piece_shell' | 'single_enclosure' | 'stepped_din' | 'flanged_box';
  bodyShape: 'rounded_rect' | 'stadium' | 'chamfer_rect';
  dimensionsMm: {
    width: number;
    depth: number;
    height: number;
  };
  wallThicknessMm: number;
  cornerRadiusMm: number;
  edgeBevelMm: number;
  bodyColorHex: string;
  interiorColorHex: string;
  accentColorHex: string;
  roughness: number;
  metalness: number;
  hasDinRailChannel?: boolean;
  topCover?: {
    enabled: boolean;
    heightMm: number;
    lipHeightMm?: number;
    recessedPanel?: {
      widthMm: number;
      depthMm: number;
      depthOffsetMm: number;
      offsetXMm: number;
      offsetZMm: number;
      cornerRadiusMm: number;
    };
    embossedLabel?: TechnicalEmbossedLabelSpec;
  };
  bottomBase: {
    heightMm: number;
    isHollow: boolean;
    floorThicknessMm: number;
  };
  protrusions: TechnicalProtrusionSpec[];
  cutouts: TechnicalCutoutSpec[];
  holeArrays: CasingHoleArraySpec[];
  summary: string;
}

export interface ReconstructionParams {
  extrusionDepth: number;
  bevelSize: number;
  smoothingPasses: number;
  bgThreshold: number;
  resolutionGrid: number;
  reconstructionStyle?: 'casing_cad' | 'organic_relief';
  symmetryMode: 'enclosure_solid' | 'bilateral_mirror' | 'relief_plate' | 'parametric_cad';
  unitScaleMm?: number;
  technicalDrawing?: TechnicalDrawingSpec;
  casingBlueprint?: CasingBlueprint;
  parametricShape?: {
    kind: 'din_enclosure' | 'project_box' | 'heatsink' | 'mounting_bracket';
    widthMm: number;
    heightMm: number;
    depthMm: number;
    holeRows: number;
    ventSlots: number;
    colorHex: string;
  };
  uploadedModelFormat?: 'glb' | 'stl' | 'obj';
  serializedGeometry?: {
    positions: number[];
    normals: number[];
    uvs?: number[];
    indices?: number[];
    colorHex?: string;
  };
  partsMeta?: Array<{
    id: string;
    name: string;
    faces: number;
    vertices: number;
    colorHex: string;
  }>;
  aiAnalysis?: {
    objectClass: string;
    estimatedMaterial: string;
    suggestedDepthRatio: number;
    hasCutouts: boolean;
    summary: string;
  };
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  avatarColor: text('avatar_color').notNull().default('#5c5ce6'),
  credits: integer('credits').notNull().default(120),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const models = pgTable('models', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  projectId: integer('project_id').references(() => projects.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  sourceType: text('source_type').notNull().default('image_to_3d'),
  generationMode: text('generation_mode').notNull().default('hd_model'),
  topologyType: text('topology_type').notNull().default('Triangle'),
  status: text('status').notNull().default('ready'),
  privacy: text('privacy').notNull().default('public'),
  generateInParts: boolean('generate_in_parts').notNull().default(false),
  texture8k: boolean('texture_8k').notNull().default(false),
  isFavorite: boolean('is_favorite').notNull().default(false),
  sourceImageDataUrl: text('source_image_data_url'),
  previewImageDataUrl: text('preview_image_data_url'),
  meshPayloadJson: jsonb('mesh_payload_json').$type<ReconstructionParams>().notNull(),
  facesCount: integer('faces_count').notNull().default(0),
  verticesCount: integer('vertices_count').notNull().default(0),
  edgesCount: integer('edges_count').notNull().default(0),
  isWatertight: boolean('is_watertight').notNull().default(true),
  dimensionsMmJson: jsonb('dimensions_mm_json').$type<DimensionsMm>().notNull(),
  materialPreset: text('material_preset').notNull().default('original'),
  shadingMode: text('shading_mode').notNull().default('textured'),
  roughness: doublePrecision('roughness').notNull().default(0.42),
  metalness: doublePrecision('metalness').notNull().default(0.08),
  generationDurationMs: integer('generation_duration_ms').notNull().default(0),
  exportCount: integer('export_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const modelVersions = pgTable('model_versions', {
  id: serial('id').primaryKey(),
  modelId: integer('model_id')
    .notNull()
    .references(() => models.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  topologyType: text('topology_type').notNull(),
  facesCount: integer('faces_count').notNull(),
  verticesCount: integer('vertices_count').notNull(),
  snapshotJson: jsonb('snapshot_json')
    .$type<{
      materialPreset: string;
      shadingMode: string;
      roughness: number;
      metalness: number;
      topologyType: string;
    }>()
    .notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const modelComments = pgTable('model_comments', {
  id: serial('id').primaryKey(),
  modelId: integer('model_id')
    .notNull()
    .references(() => models.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
