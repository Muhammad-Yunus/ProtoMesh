import type { DimensionsMm, ReconstructionParams } from '../db/schema.ts';

export interface UserProfile {
  id: number;
  email: string;
  displayName: string;
  avatarColor: string;
  credits: number;
  createdAt: string;
}

export interface ProjectItem {
  id: number;
  userId: number;
  name: string;
  description: string;
  createdAt: string;
}

export interface ModelSummary {
  id: number;
  userId: number;
  projectId: number | null;
  title: string;
  sourceType: 'image_to_3d' | 'multi_view' | 'text_to_3d' | 'uploaded_3d' | string;
  generationMode: 'hd_model' | 'smart_mesh' | string;
  topologyType: 'Triangle' | 'Quad' | string;
  status: 'generating' | 'ready' | 'failed' | string;
  privacy: 'public' | 'private' | string;
  generateInParts: boolean;
  texture8k: boolean;
  isFavorite: boolean;
  sourceImageDataUrl: string | null;
  previewImageDataUrl: string | null;
  facesCount: number;
  verticesCount: number;
  edgesCount: number;
  isWatertight: boolean;
  dimensionsMmJson: DimensionsMm;
  materialPreset: string;
  shadingMode: string;
  roughness: number;
  metalness: number;
  generationDurationMs: number;
  exportCount: number;
  createdAt: string;
  updatedAt: string;
  authorName?: string;
}

export interface ModelRecord extends ModelSummary {
  meshPayloadJson: ReconstructionParams;
}

export interface ModelVersionItem {
  id: number;
  modelId: number;
  userId: number;
  label: string;
  topologyType: string;
  facesCount: number;
  verticesCount: number;
  snapshotJson: {
    materialPreset: string;
    shadingMode: string;
    roughness: number;
    metalness: number;
    topologyType: string;
  };
  createdAt: string;
}

export interface ModelCommentItem {
  id: number;
  modelId: number;
  body: string;
  createdAt: string;
  authorName: string;
  avatarColor: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface HealthStatus {
  ok: boolean;
  dbConfigured: boolean;
  dbConnected: boolean;
  dbError?: string;
  geminiConfigured: boolean;
}

export interface GenerationSettings {
  mode: 'hd_model' | 'smart_mesh';
  inputTab: 'single_image' | 'multi_view' | 'batch_ref' | 'parametric';
  reconstructionStyle: 'casing_cad' | 'organic_relief';
  topologyType: 'Triangle' | 'Quad';
  extrusionDepth: number;
  bevelSize: number;
  smoothingPasses: number;
  bgThreshold: number;
  generateInParts: boolean;
  texture8k: boolean;
  privacy: 'public' | 'private';
}

export interface TopologyStats {
  topologyType: 'Triangle' | 'Quad';
  faces: number;
  vertices: number;
  edges: number;
  isWatertight: boolean;
  boundaryEdges: number;
  eulerCharacteristic: number;
  dimensionsMm: DimensionsMm;
  overhangPercent: number;
  parts: Array<{
    id: string;
    name: string;
    faces: number;
    vertices: number;
    colorHex: string;
  }>;
}

export interface PrintabilityReport {
  isPrintable: boolean;
  isWatertight: boolean;
  boundaryEdges: number;
  overhangPercent: number;
  minWallMm: number;
  dimensionsMm: DimensionsMm;
  warnings: string[];
  recommendations: string[];
}
