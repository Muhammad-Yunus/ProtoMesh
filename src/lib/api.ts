import type {
  HealthStatus,
  ModelCommentItem,
  ModelRecord,
  ModelSummary,
  ModelVersionItem,
  NotificationItem,
  ProjectItem,
  UserProfile,
} from '../types/protomesh.ts';
import type {
  CasingBlueprint,
  DimensionsMm,
  ReconstructionParams,
  TechnicalDrawingSpec,
} from '../db/schema.ts';

let memoryBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return memoryBearerToken;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryBearerToken) {
    headers.set('Authorization', `Bearer ${memoryBearerToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  let parseFailed = false;
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      } else {
        parseFailed = true;
      }
    } catch {
      parseFailed = true;
      data = { error: text };
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof data.error === 'string' && data.error.length > 0
        ? data.error
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  if (parseFailed) {
    throw new Error('Unexpected non-JSON response from server.');
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthStatus> {
  return apiFetch<HealthStatus>('/api/health');
}

export async function registerAccount(payload: {
  email: string;
  displayName: string;
  password: string;
}): Promise<{ token: string; user: UserProfile; projects: ProjectItem[] }> {
  const data = await apiFetch<{ token: string; user: UserProfile; projects: ProjectItem[] }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  if (!data?.token || !data?.user || typeof data.user !== 'object') {
    throw new Error('Invalid registration response from server.');
  }
  setAuthToken(data.token);
  return {
    token: data.token,
    user: data.user,
    projects: Array.isArray(data.projects) ? data.projects : [],
  };
}

export async function loginAccount(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: UserProfile; projects: ProjectItem[] }> {
  const data = await apiFetch<{ token: string; user: UserProfile; projects: ProjectItem[] }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  if (!data?.token || !data?.user || typeof data.user !== 'object') {
    throw new Error('Invalid sign-in response from server.');
  }
  setAuthToken(data.token);
  return {
    token: data.token,
    user: data.user,
    projects: Array.isArray(data.projects) ? data.projects : [],
  };
}

export async function logoutAccount(): Promise<void> {
  try {
    if (memoryBearerToken) {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    }
  } finally {
    setAuthToken(null);
  }
}

export async function fetchCurrentUser(): Promise<{
  user: UserProfile;
  projects: ProjectItem[];
  unreadNotifications: number;
}> {
  const data = await apiFetch<{
    user: UserProfile;
    projects: ProjectItem[];
    unreadNotifications: number;
  }>('/api/auth/me');
  if (!data?.user || typeof data.user !== 'object') {
    throw new Error('Invalid user session response.');
  }
  return {
    user: data.user,
    projects: Array.isArray(data.projects) ? data.projects : [],
    unreadNotifications: typeof data.unreadNotifications === 'number' ? data.unreadNotifications : 0,
  };
}

export async function createProject(payload: {
  name: string;
  description?: string;
}): Promise<{ project: ProjectItem }> {
  return apiFetch('/api/projects', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchModels(params?: {
  scope?: 'workspace' | 'mine';
  projectId?: number | null;
  favoritesOnly?: boolean;
  topology?: string | null;
}): Promise<{ models: ModelSummary[] }> {
  const qs = new URLSearchParams();
  if (params?.scope) qs.set('scope', params.scope);
  if (params?.projectId) qs.set('projectId', String(params.projectId));
  if (params?.favoritesOnly) qs.set('favoritesOnly', 'true');
  if (params?.topology) qs.set('topology', params.topology);
  const query = qs.toString();
  return apiFetch(`/api/models${query ? `?${query}` : ''}`);
}

export async function fetchModelById(id: number): Promise<{ model: ModelRecord }> {
  return apiFetch(`/api/models/${id}`);
}

export async function createModelRecord(payload: {
  projectId?: number | null;
  title: string;
  sourceType: string;
  generationMode: string;
  topologyType: string;
  privacy: 'public' | 'private';
  generateInParts: boolean;
  texture8k: boolean;
  sourceImageDataUrl?: string | null;
  previewImageDataUrl?: string | null;
  meshPayloadJson: ReconstructionParams;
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
}): Promise<{ model: ModelRecord; credits: number }> {
  return apiFetch('/api/models', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateModelRecord(
  id: number,
  payload: Partial<{
    title: string;
    privacy: 'public' | 'private';
    isFavorite: boolean;
    materialPreset: string;
    shadingMode: string;
    roughness: number;
    metalness: number;
    topologyType: 'Triangle' | 'Quad';
    facesCount: number;
    verticesCount: number;
    edgesCount: number;
    previewImageDataUrl: string;
    meshPayloadJson: ReconstructionParams;
    saveVersionLabel: string;
  }>,
): Promise<{ model: ModelRecord }> {
  return apiFetch(`/api/models/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function recordModelExport(
  id: number,
  format: 'glb' | 'stl' | '3mf' | 'obj',
): Promise<{ exportCount: number }> {
  return apiFetch(`/api/models/${id}/export`, {
    method: 'POST',
    body: JSON.stringify({ format }),
  });
}

export async function deleteModelRecord(id: number): Promise<void> {
  await apiFetch(`/api/models/${id}`, { method: 'DELETE' });
}

export async function batchDeleteModels(ids: number[]): Promise<{ deletedIds: number[] }> {
  return apiFetch('/api/models/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export async function fetchModelVersions(id: number): Promise<{ versions: ModelVersionItem[] }> {
  return apiFetch(`/api/models/${id}/versions`);
}

export async function fetchModelComments(id: number): Promise<{ comments: ModelCommentItem[] }> {
  return apiFetch(`/api/models/${id}/comments`);
}

export async function addModelComment(
  id: number,
  body: string,
): Promise<{ comment: ModelCommentItem }> {
  return apiFetch(`/api/models/${id}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

export async function fetchNotifications(): Promise<{ notifications: NotificationItem[] }> {
  return apiFetch('/api/notifications');
}

export async function markNotificationsRead(): Promise<void> {
  await apiFetch('/api/notifications/read', { method: 'PATCH' });
}

export async function analyzeImageWithAI(imageDataUrl: string): Promise<{
  analysis: {
    objectClass: string;
    estimatedMaterial: string;
    suggestedDepthRatio: number;
    hasCutouts: boolean;
    summary: string;
  };
}> {
  return apiFetch('/api/ai/analyze-image', {
    method: 'POST',
    body: JSON.stringify({ imageDataUrl }),
  });
}

export async function reconstructCasingWithAI(
  imageDataUrl: string,
): Promise<{ blueprint: CasingBlueprint }> {
  return apiFetch('/api/ai/reconstruct-casing', {
    method: 'POST',
    body: JSON.stringify({ imageDataUrl }),
  });
}

export async function reconstructTechnicalDrawingWithAI(
  imageDataUrl: string,
): Promise<{ spec: TechnicalDrawingSpec }> {
  return apiFetch('/api/ai/reconstruct-technical', {
    method: 'POST',
    body: JSON.stringify({ imageDataUrl }),
  });
}
