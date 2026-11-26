import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { X } from 'lucide-react';
import type { ReconstructionParams } from './db/schema.ts';
import {
  addModelComment,
  analyzeImageWithAI,
  batchDeleteModels,
  createModelRecord,
  createProject,
  fetchCurrentUser,
  fetchHealth,
  fetchModelById,
  fetchModelComments,
  fetchModels,
  fetchModelVersions,
  fetchNotifications,
  loginAccount,
  logoutAccount,
  markNotificationsRead,
  reconstructTechnicalDrawingWithAI,
  recordModelExport,
  registerAccount,
  updateModelRecord,
} from './lib/api.ts';
import {
  analyzeImageToDepthField,
  buildCasingMeshFromBlueprint,
  buildGroupFromSerializedGeometry,
  buildParametricCadGroup,
  buildPointCloudFromGroup,
  buildPointCloudGeometry,
  buildSolidMeshGroupFromField,
  buildTechnicalDrawingMesh,
  compressSourceImageDataUrl,
  computeTopologyAndPrintability,
  downscaleImageForAi,
  exportModelGroup,
  parseUploaded3DFile,
  validateTechnicalDrawingHeuristic,
} from './lib/img2threejs.ts';
import type {
  GenerationSettings,
  HealthStatus,
  ModelCommentItem,
  ModelRecord,
  ModelSummary,
  ModelVersionItem,
  NotificationItem,
  PrintabilityReport,
  ProjectItem,
  TopologyStats,
  UserProfile,
} from './types/protomesh.ts';
import { TopBar } from './components/TopBar.tsx';
import { LeftRail } from './components/LeftRail.tsx';
import { GeneratePanel } from './components/GeneratePanel.tsx';
import { RightPanel } from './components/RightPanel.tsx';
import { ThreeViewport, type ThreeViewportHandle } from './components/ThreeViewport.tsx';
import { ViewportOverlays } from './components/ViewportOverlays.tsx';
import {
  AuthModal,
  ExportModal,
  HelpShortcutsModal,
  HistoryCommentsModal,
  PrintabilityModal,
  ProjectModal,
  SettingsModal,
} from './components/Modals.tsx';

interface ViewportSnapshotState {
  shadingMode: 'clay' | 'textured' | 'normal';
  materialPreset: 'original' | 'silver' | 'copper' | 'anodized' | 'mint';
  roughness: number;
  metalness: number;
  explodeFactor: number;
}

export default function App() {
  const viewportRef = useRef<ThreeViewportHandle | null>(null);
  const cancelGenRef = useRef(false);

  // Backend & Auth State
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  // Navigation & Drawer State
  const [activeView, setActiveView] = useState<'workspace' | 'home'>('workspace');
  const [activeRailTool, setActiveRailTool] = useState<'image' | 'model' | 'project'>('model');
  const [rightTab, setRightTab] = useState<'assets' | 'property'>('assets');
  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);

  // Generation Form State
  const [settings, setSettings] = useState<GenerationSettings>({
    mode: 'hd_model',
    inputTab: 'single_image',
    reconstructionStyle: 'casing_cad',
    topologyType: 'Triangle',
    extrusionDepth: 0.48,
    bevelSize: 0.08,
    smoothingPasses: 2,
    bgThreshold: 0.14,
    generateInParts: false,
    texture8k: false,
    privacy: 'public',
  });
  const [uploadedImageDataUrl, setUploadedImageDataUrl] = useState<string | null>(null);
  const [uploadedTitle, setUploadedTitle] = useState('');
  const [aiAnalysisSummary, setAiAnalysisSummary] = useState<string | null>(null);
  const [drawingValidationError, setDrawingValidationError] = useState<string | null>(null);
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [parametricConfig, setParametricConfig] = useState<
    NonNullable<ReconstructionParams['parametricShape']>
  >({
    kind: 'din_enclosure',
    widthMm: 95,
    heightMm: 70,
    depthMm: 38,
    holeRows: 2,
    ventSlots: 12,
    colorHex: '#eceae4',
  });

  // 3D Viewport & Reconstruction State
  const [phase, setPhase] = useState<'empty' | 'generating' | 'ready'>('empty');
  const [pointCloudData, setPointCloudData] = useState<{
    geometry: THREE.BufferGeometry;
    targetPositions: Float32Array;
    scatterPositions: Float32Array;
  } | null>(null);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [generationStageText, setGenerationStageText] = useState('');
  const [generatingElapsedSec, setGeneratingElapsedSec] = useState(0);

  const [meshGroup, setMeshGroup] = useState<THREE.Group | null>(null);
  const [currentUnitScaleMm, setCurrentUnitScaleMm] = useState<number>(45);
  const [topologyStats, setTopologyStats] = useState<TopologyStats | null>(null);
  const [printReport, setPrintReport] = useState<PrintabilityReport | null>(null);
  const [activeModel, setActiveModel] = useState<ModelRecord | null>(null);

  // Viewport Visual Controls
  const [shadingMode, setShadingMode] = useState<'clay' | 'textured' | 'normal'>('textured');
  const [materialPreset, setMaterialPreset] = useState<
    'original' | 'silver' | 'copper' | 'anodized' | 'mint'
  >('original');
  const [roughness, setRoughness] = useState(0.42);
  const [metalness, setMetalness] = useState(0.08);
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [wireframeOverlay, setWireframeOverlay] = useState(false);
  const [printBedVisible, setPrintBedVisible] = useState(false);
  const [studioLightIntensity, setStudioLightIntensity] = useState(1.0);
  const [hiddenPartNames, setHiddenPartNames] = useState<string[]>([]);
  const [sourceCompareOpen, setSourceCompareOpen] = useState(false);

  // Undo / Redo Stacks
  const [undoStack, setUndoStack] = useState<ViewportSnapshotState[]>([]);
  const [redoStack, setRedoStack] = useState<ViewportSnapshotState[]>([]);

  // Models List & Filters
  const [models, setModels] = useState<ModelSummary[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [topologyFilter, setTopologyFilter] = useState<string | null>(null);

  // Modals & Toasts
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [printabilityModalOpen, setPrintabilityModalOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [historyCommentsMode, setHistoryCommentsMode] = useState<'history' | 'comments' | null>(
    null,
  );
  const [modelVersions, setModelVersions] = useState<ModelVersionItem[]>([]);
  const [modelComments, setModelComments] = useState<ModelCommentItem[]>([]);
  const [toast, setToast] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [dbBannerDismissed, setDbBannerDismissed] = useState(false);

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3600);
  }, []);

  const loadModelsList = useCallback(async () => {
    setIsLoadingModels(true);
    try {
      const data = await fetchModels({
        projectId: activeProjectId,
        favoritesOnly,
        topology: topologyFilter,
      });
      setModels(Array.isArray(data.models) ? data.models : []);
    } catch {
      // Handled by health status banner when DB disconnected
    } finally {
      setIsLoadingModels(false);
    }
  }, [activeProjectId, favoritesOnly, topologyFilter]);

  useEffect(() => {
    fetchHealth()
      .then((h) => {
        setHealth(h);
        if (h.dbConnected) {
          loadModelsList();
        }
      })
      .catch(() => {});
  }, [loadModelsList]);

  useEffect(() => {
    if (health?.dbConnected) {
      loadModelsList();
    }
  }, [health?.dbConnected, activeProjectId, favoritesOnly, topologyFilter, user?.id, loadModelsList]);

  const refreshNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const data = await fetchNotifications();
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      setNotifications(list);
      setUnreadCount(list.filter((n) => !n.isRead).length);
    } catch {
      // Ignore if DB unavailable
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshNotifications();
    } else {
      setNotifications([]);
      setUnreadCount(0);
    }
  }, [user, refreshNotifications]);

  // Helper to push undo state before visual property change
  const pushUndoSnapshot = useCallback(() => {
    setUndoStack((prev) => [
      ...prev.slice(-19),
      { shadingMode, materialPreset, roughness, metalness, explodeFactor },
    ]);
    setRedoStack([]);
  }, [shadingMode, materialPreset, roughness, metalness, explodeFactor]);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [
      ...r,
      { shadingMode, materialPreset, roughness, metalness, explodeFactor },
    ]);
    setUndoStack((u) => u.slice(0, -1));
    setShadingMode(prev.shadingMode);
    setMaterialPreset(prev.materialPreset);
    setRoughness(prev.roughness);
    setMetalness(prev.metalness);
    setExplodeFactor(prev.explodeFactor);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [
      ...u,
      { shadingMode, materialPreset, roughness, metalness, explodeFactor },
    ]);
    setRedoStack((r) => r.slice(0, -1));
    setShadingMode(next.shadingMode);
    setMaterialPreset(next.materialPreset);
    setRoughness(next.roughness);
    setMetalness(next.metalness);
    setExplodeFactor(next.explodeFactor);
  };

  // Auth handlers
  const handleLogin = async (email: string, password: string) => {
    const res = await loginAccount({ email, password });
    if (!res?.user) {
      throw new Error('Invalid sign-in response from server.');
    }
    setUser(res.user);
    setProjects(Array.isArray(res.projects) ? res.projects : []);
    try {
      const me = await fetchCurrentUser();
      setUnreadCount(me?.unreadNotifications ?? 0);
    } catch {
      setUnreadCount(0);
    }
    const displayLabel = res.user.displayName || res.user.email || 'User';
    showToast(`Welcome back, ${displayLabel}`);
  };

  const handleRegister = async (email: string, displayName: string, password: string) => {
    const res = await registerAccount({ email, displayName, password });
    if (!res?.user) {
      throw new Error('Invalid registration response from server.');
    }
    setUser(res.user);
    setProjects(Array.isArray(res.projects) ? res.projects : []);
    setUnreadCount(1);
    const displayLabel = res.user.displayName || res.user.email || displayName || 'User';
    showToast(`Account created for ${displayLabel}`);
  };

  const handleLogout = async () => {
    await logoutAccount();
    setUser(null);
    setProjects([]);
    setActiveProjectId(null);
    showToast('Signed out');
  };

  // Upload 2D technical drawing image (high resolution preserved for reading dimension numbers)
  const handleUploadImageFile = async (file: File) => {
    try {
      const compressed = await compressSourceImageDataUrl(file, 1600);
      setUploadedImageDataUrl(compressed);
      setUploadedTitle(file.name.replace(/\.[^.]+$/, ''));
      setAiAnalysisSummary(null);
      setDrawingValidationError(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load image', 'error');
    }
  };

  const handleRunAiAnalysis = async () => {
    if (!uploadedImageDataUrl) return;
    setIsAnalyzingAi(true);
    setDrawingValidationError(null);
    try {
      const crispImg = await downscaleImageForAi(uploadedImageDataUrl, 1400);
      const { spec } = await reconstructTechnicalDrawingWithAI(crispImg);
      if (!spec.isTechnicalDrawing) {
        const reason =
          spec.rejectionReason ||
          'Gambar bukan gambar teknik CAD 2D. Unggah lembar gambar teknik casing elektronik.';
        setDrawingValidationError(reason);
        setAiAnalysisSummary(null);
        showToast(reason, 'error');
        return;
      }
      setAiAnalysisSummary(
        `${spec.title} · ${spec.dimensionsMm.width}×${spec.dimensionsMm.depth}×${spec.dimensionsMm.height} mm · ${spec.materialSpec}`,
      );
      if (!uploadedTitle.trim() && spec.title) setUploadedTitle(spec.title);
    } catch (err) {
      // Fallback to basic structural analysis if logged in
      if (user) {
        try {
          const { analysis } = await analyzeImageWithAI(uploadedImageDataUrl);
          setAiAnalysisSummary(`${analysis.objectClass} (${analysis.estimatedMaterial}) — ${analysis.summary}`);
          return;
        } catch {
          // Ignore and show outer error
        }
      }
      showToast(err instanceof Error ? err.message : 'CAD drawing check unavailable', 'error');
    } finally {
      setIsAnalyzingAi(false);
    }
  };

  // Core 2D Technical Drawing -> Point Cloud -> 3D Electronic Casing Mesh Pipeline
  const handleGenerate = async () => {
    if (settings.inputTab !== 'parametric' && !uploadedImageDataUrl) {
      showToast('Please upload a 2D technical drawing of an electronic casing first.', 'error');
      return;
    }

    setDrawingValidationError(null);
    cancelGenRef.current = false;
    setMobileLeftOpen(false);
    setActiveView('workspace');
    setPhase('generating');
    setGenerationProgress(6);
    setGeneratingElapsedSec(0);
    setHiddenPartNames([]);
    setExplodeFactor(0);
    setUndoStack([]);
    setRedoStack([]);

    const startTime = performance.now();
    const timerInterval = window.setInterval(() => {
      setGeneratingElapsedSec(Math.floor((performance.now() - startTime) / 1000));
    }, 500);

    try {
      const gridRes = settings.mode === 'hd_model' ? 124 : 74;
      const isHd = settings.mode === 'hd_model';
      const reconParams: ReconstructionParams = {
        extrusionDepth: settings.extrusionDepth,
        bevelSize: settings.bevelSize,
        smoothingPasses: settings.smoothingPasses,
        bgThreshold: settings.bgThreshold,
        resolutionGrid: gridRes,
        reconstructionStyle: settings.reconstructionStyle,
        symmetryMode:
          settings.inputTab === 'parametric' ? 'parametric_cad' : 'enclosure_solid',
        parametricShape: settings.inputTab === 'parametric' ? parametricConfig : undefined,
      };

      let finalGroup: THREE.Group;
      let sourceImgUrl = uploadedImageDataUrl;
      let modelTitle =
        uploadedTitle.trim() ||
        (settings.inputTab === 'parametric'
          ? `${parametricConfig.kind.replace('_', ' ')} (${parametricConfig.widthMm}mm)`
          : '3D Component Enclosure');
      let initialRoughness = 0.42;
      let initialMetalness = 0.08;

      let unitScaleMm = 45;
      if (settings.inputTab === 'parametric') {
        setGenerationStageText('Generating 2D blueprint & CAD profile...');
        setGenerationProgress(22);
        const { group, preview2DDataUrl } = buildParametricCadGroup(
          parametricConfig,
          settings.generateInParts,
        );
        sourceImgUrl = preview2DDataUrl;
        setUploadedImageDataUrl(preview2DDataUrl);

        setGenerationStageText('Sampling 3D CAD surface point cloud...');
        const pc = buildPointCloudFromGroup(group, isHd ? 14000 : 8000);
        setPointCloudData(pc);

        for (let p = 32; p <= 94; p += 12) {
          if (cancelGenRef.current) throw new Error('CANCELLED');
          setGenerationProgress(p);
          setGenerationStageText(
            p < 65
              ? 'Converging 3D point cloud...'
              : 'Building manifold CAD shell & bevels...',
          );
          await new Promise((r) => setTimeout(r, 200));
        }
        finalGroup = group;
      } else {
        setGenerationStageText('Validating 2D technical drawing & reading CAD dimensions...');
        setGenerationProgress(16);

        const fieldPromise = analyzeImageToDepthField(
          uploadedImageDataUrl!,
          reconParams,
          settings.texture8k,
        );
        const aiPromise =
          health?.geminiConfigured !== false
            ? downscaleImageForAi(uploadedImageDataUrl!, 1400).then((crispImg) =>
                reconstructTechnicalDrawingWithAI(crispImg),
              )
            : Promise.resolve(null);

        const [field, aiRes] = await Promise.all([
          fieldPromise,
          aiPromise.catch((err) => {
            throw err;
          }),
        ]);
        if (cancelGenRef.current) throw new Error('CANCELLED');

        if (aiRes?.spec) {
          const spec = aiRes.spec;
          if (!spec.isTechnicalDrawing) {
            const reason =
              spec.rejectionReason ||
              'Gambar bukan gambar teknik CAD 2D. Unggah lembar gambar teknik casing elektronik dengan tampak proyeksi dan ukuran dimensi (mm).';
            setDrawingValidationError(reason);
            throw new Error(reason);
          }

          reconParams.technicalDrawing = spec;
          if (!uploadedTitle.trim() && spec.title) {
            modelTitle = spec.title;
            setUploadedTitle(spec.title);
          }
          setAiAnalysisSummary(
            `${spec.title} · ${spec.dimensionsMm.width}×${spec.dimensionsMm.depth}×${spec.dimensionsMm.height} mm · ${spec.materialSpec}`,
          );
          initialRoughness = spec.roughness ?? 0.55;
          initialMetalness = spec.metalness ?? 0.05;

          setGenerationStageText('Constructing 1:1 mm watertight electronic casing CAD...');
          setGenerationProgress(34);
          const built = buildTechnicalDrawingMesh(
            spec,
            reconParams,
            settings.generateInParts,
            isHd,
          );
          finalGroup = built.group;
          unitScaleMm = built.unitScaleMm;
          reconParams.unitScaleMm = unitScaleMm;
        } else {
          // Offline / unconfigured Gemini strict heuristic check
          const check = validateTechnicalDrawingHeuristic(field);
          if (!check.valid) {
            const reason =
              check.reason ||
              'Gambar harus berupa gambar teknik 2D CAD casing elektronik.';
            setDrawingValidationError(reason);
            throw new Error(reason);
          }
          throw new Error(
            'GEMINI_API_KEY diperlukan untuk membaca dimensi & fitur gambar teknik CAD 2D secara akurat.',
          );
        }

        setGenerationStageText('Generating 3D volumetric point cloud...');
        const pc = buildPointCloudFromGroup(finalGroup, isHd ? 14000 : 8000);
        setPointCloudData(pc);

        for (let p = 42; p <= 92; p += 10) {
          if (cancelGenRef.current) throw new Error('CANCELLED');
          setGenerationProgress(p);
          setGenerationStageText(
            p < 68
              ? 'Aligning 3D casing point cloud to millimeter blueprint...'
              : 'Refining beveled edges, cutouts, protrusions & manifold topology...',
          );
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      if (cancelGenRef.current) throw new Error('CANCELLED');

      setGenerationStageText('Verifying manifold topology & millimeter dimensions...');
      setGenerationProgress(96);
      const { stats, report } = computeTopologyAndPrintability(
        finalGroup,
        settings.topologyType,
        unitScaleMm,
      );

      reconParams.partsMeta = stats.parts;
      setCurrentUnitScaleMm(unitScaleMm);
      setMeshGroup(finalGroup);
      setTopologyStats(stats);
      setPrintReport(report);
      setShadingMode('textured');
      setMaterialPreset('original');
      setRoughness(initialRoughness);
      setMetalness(initialMetalness);
      setPhase('ready');
      setPointCloudData(null);

      // Capture real WebGL snapshot on next animation frame for DB thumbnail
      await new Promise((r) => setTimeout(r, 120));
      const previewSnap = viewportRef.current?.captureSnapshotDataUrl() || sourceImgUrl;
      const durationMs = Math.round(performance.now() - startTime);

      if (user && health?.dbConnected) {
        try {
          const saved = await createModelRecord({
            projectId: activeProjectId,
            title: modelTitle,
            sourceType:
              settings.inputTab === 'parametric'
                ? 'text_to_3d'
                : settings.inputTab === 'multi_view'
                  ? 'multi_view'
                  : 'image_to_3d',
            generationMode: settings.mode,
            topologyType: settings.topologyType,
            privacy: settings.privacy,
            generateInParts: settings.generateInParts,
            texture8k: settings.texture8k,
            sourceImageDataUrl: sourceImgUrl,
            previewImageDataUrl: previewSnap,
            meshPayloadJson: reconParams,
            facesCount: stats.faces,
            verticesCount: stats.vertices,
            edgesCount: stats.edges,
            isWatertight: stats.isWatertight,
            dimensionsMmJson: stats.dimensionsMm,
            materialPreset: 'original',
            shadingMode: 'textured',
            roughness: 0.42,
            metalness: 0.08,
            generationDurationMs: durationMs,
          });
          setActiveModel(saved.model);
          setUser((u) => (u ? { ...u, credits: saved.credits } : u));
          await loadModelsList();
          await refreshNotifications();
          showToast(`"${saved.model.title}" saved to PostgreSQL`);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not save to DB', 'error');
        }
      } else {
        setActiveModel(null);
        showToast('3D mesh generated! Sign in to persist models to your PostgreSQL workspace.');
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'CANCELLED') {
        showToast('Generation cancelled');
      } else {
        showToast(err instanceof Error ? err.message : '3D reconstruction failed', 'error');
      }
      setPhase(meshGroup ? 'ready' : 'empty');
      setPointCloudData(null);
    } finally {
      window.clearInterval(timerInterval);
    }
  };

  // Upload existing OBJ / STL / GLB 3D model
  const handleUpload3DFile = async (file: File) => {
    try {
      const { group, format, serializedGeometry } = await parseUploaded3DFile(file);
      const { stats, report } = computeTopologyAndPrintability(group, 'Triangle');

      setMeshGroup(group);
      setTopologyStats(stats);
      setPrintReport(report);
      setShadingMode('textured');
      setMaterialPreset('silver');
      setRoughness(0.35);
      setMetalness(0.35);
      setHiddenPartNames([]);
      setPhase('ready');
      setActiveView('workspace');

      await new Promise((r) => setTimeout(r, 120));
      const previewSnap = viewportRef.current?.captureSnapshotDataUrl() || null;

      if (user && health?.dbConnected) {
        const title = file.name.replace(/\.[^.]+$/, '');
        const saved = await createModelRecord({
          projectId: activeProjectId,
          title,
          sourceType: 'uploaded_3d',
          generationMode: 'hd_model',
          topologyType: 'Triangle',
          privacy: settings.privacy,
          generateInParts: stats.parts.length > 1,
          texture8k: false,
          sourceImageDataUrl: null,
          previewImageDataUrl: previewSnap,
          meshPayloadJson: {
            extrusionDepth: 0.5,
            bevelSize: 0.05,
            smoothingPasses: 0,
            bgThreshold: 0.1,
            resolutionGrid: 100,
            symmetryMode: 'enclosure_solid',
            uploadedModelFormat: format,
            serializedGeometry,
            partsMeta: stats.parts,
          },
          facesCount: stats.faces,
          verticesCount: stats.vertices,
          edgesCount: stats.edges,
          isWatertight: stats.isWatertight,
          dimensionsMmJson: stats.dimensionsMm,
          materialPreset: 'silver',
          shadingMode: 'textured',
          roughness: 0.35,
          metalness: 0.35,
          generationDurationMs: 0,
        });
        setActiveModel(saved.model);
        await loadModelsList();
        await refreshNotifications();
        showToast(`Imported ${format.toUpperCase()} model to workspace`);
      } else {
        setActiveModel(null);
        showToast(`Loaded ${format.toUpperCase()} mesh in viewport. Sign in to save to PostgreSQL.`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to parse 3D model', 'error');
    }
  };

  // Load saved model from PostgreSQL into Three.js viewport
  const handleSelectModel = async (id: number) => {
    try {
      const { model } = await fetchModelById(id);
      setActiveModel(model);
      setActiveView('workspace');
      setMobileRightOpen(false);
      setHiddenPartNames([]);
      setExplodeFactor(0);
      setUndoStack([]);
      setRedoStack([]);

      let group: THREE.Group | null = null;
      let restoredScaleMm = model.meshPayloadJson?.unitScaleMm ?? 45;
      const payload = model.meshPayloadJson;

      if (payload.serializedGeometry) {
        group = buildGroupFromSerializedGeometry(payload.serializedGeometry);
      } else if (payload.technicalDrawing) {
        const built = buildTechnicalDrawingMesh(
          payload.technicalDrawing,
          payload,
          model.generateInParts,
          model.generationMode !== 'smart_mesh',
        );
        group = built.group;
        restoredScaleMm = built.unitScaleMm;
      } else if (payload.casingBlueprint) {
        group = buildCasingMeshFromBlueprint(
          payload.casingBlueprint,
          payload,
          model.generateInParts,
          model.generationMode !== 'smart_mesh',
        );
      } else if (payload.parametricShape) {
        group = buildParametricCadGroup(payload.parametricShape, model.generateInParts).group;
      } else if (model.sourceImageDataUrl) {
        const field = await analyzeImageToDepthField(
          model.sourceImageDataUrl,
          payload,
          model.texture8k,
        );
        group = buildSolidMeshGroupFromField(field, payload, model.generateInParts);
      }

      if (group) {
        const topo = model.topologyType === 'Quad' ? 'Quad' : 'Triangle';
        const { stats, report } = computeTopologyAndPrintability(group, topo, restoredScaleMm);
        setCurrentUnitScaleMm(restoredScaleMm);
        setMeshGroup(group);
        setTopologyStats(stats);
        setPrintReport(report);
        setShadingMode(
          model.shadingMode === 'clay' || model.shadingMode === 'normal'
            ? model.shadingMode
            : 'textured',
        );
        setMaterialPreset(
          (model.materialPreset as typeof materialPreset) || 'original',
        );
        setRoughness(model.roughness ?? 0.42);
        setMetalness(model.metalness ?? 0.08);
        if (model.sourceImageDataUrl) {
          setUploadedImageDataUrl(model.sourceImageDataUrl);
          setUploadedTitle(model.title);
        }
        setPhase('ready');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load model', 'error');
    }
  };

  // Persist visual property updates to PostgreSQL when model is owned by user
  const syncModelPatch = async (
    patch: Parameters<typeof updateModelRecord>[1],
  ) => {
    if (!activeModel || !user || activeModel.userId !== user.id) return;
    try {
      const { model } = await updateModelRecord(activeModel.id, patch);
      setActiveModel(model);
      setModels((prev) => prev.map((m) => (m.id === model.id ? { ...m, ...model } : m)));
    } catch {
      // Non-fatal background sync
    }
  };

  const handleToggleFavorite = async () => {
    if (!activeModel) return;
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    const nextFav = !activeModel.isFavorite;
    setActiveModel({ ...activeModel, isFavorite: nextFav });
    await syncModelPatch({ isFavorite: nextFav });
    showToast(nextFav ? 'Added to favorites' : 'Removed from favorites');
  };

  const handleExport = async (format: 'glb' | 'stl' | '3mf' | 'obj', scaleMm: number) => {
    if (!meshGroup) return;
    const title = activeModel?.title || uploadedTitle || 'ProtoMesh_Component';
    await exportModelGroup(meshGroup, format, title, scaleMm);
    if (activeModel) {
      try {
        const res = await recordModelExport(activeModel.id, format);
        setActiveModel({ ...activeModel, exportCount: res.exportCount });
        await refreshNotifications();
      } catch {
        // Ignore
      }
    }
    showToast(`Exported ${title}.${format}`);
  };

  const handleSnapshot = () => {
    if (phase !== 'ready') {
      viewportRef.current?.resetCamera();
      showToast('Camera reset to isometric view');
      return;
    }
    const url = viewportRef.current?.captureSnapshotDataUrl();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeModel?.title || 'protomesh_render').replace(/\s+/g, '_')}.png`;
    a.click();
    showToast('Viewport snapshot downloaded');
  };

  const handleOpenHistoryOrComments = async (mode: 'history' | 'comments') => {
    if (!activeModel) {
      showToast('Save or select a model first to view history & notes.');
      return;
    }
    setHistoryCommentsMode(mode);
    try {
      if (mode === 'history') {
        const res = await fetchModelVersions(activeModel.id);
        setModelVersions(res.versions);
      } else {
        const res = await fetchModelComments(activeModel.id);
        setModelComments(res.comments);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load data', 'error');
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0e0f13] text-zinc-100">
      {/* Top Header */}
      <TopBar
        user={user}
        projects={projects}
        activeProjectId={activeProjectId}
        activeView={activeView}
        notifications={notifications}
        unreadCount={unreadCount}
        onSelectView={setActiveView}
        onSelectProject={setActiveProjectId}
        onOpenHelp={() => setHelpModalOpen(true)}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onMarkNotificationsRead={async () => {
          setUnreadCount(0);
          await markNotificationsRead().catch(() => {});
        }}
        onToggleMobileLeft={() => {
          setMobileLeftOpen((v) => !v);
          setMobileRightOpen(false);
        }}
        onToggleMobileRight={() => {
          setMobileRightOpen((v) => !v);
          setMobileLeftOpen(false);
        }}
      />

      {/* Database Connectivity Alert Banner (only if DB unreachable/unconfigured) */}
      {health && !health.dbConnected && !dbBannerDismissed && (
        <div className="flex items-center justify-between gap-3 bg-amber-500/15 border-b border-amber-500/25 px-4 py-2 text-xs text-amber-200">
          <p className="truncate">
            PostgreSQL connection needed for persistence &amp; auth: configure <code className="font-mono-tabular">DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME</code> in <strong>Settings &gt; Secrets</strong> ({health.dbError}). Local 3D generation &amp; GLB/STL/OBJ export remain active.
          </p>
          <button
            type="button"
            onClick={() => setDbBannerDismissed(true)}
            className="shrink-0 text-amber-300 hover:text-white"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      {activeView === 'home' ? (
        <main className="flex-1 overflow-y-auto proto-scroll p-6">
          <div className="mx-auto max-w-6xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-xl font-bold text-white">ProtoMesh Studio Gallery</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  Real 3D enclosures &amp; components persisted in PostgreSQL. Click any model to inspect topology or export GLB/STL/OBJ.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveView('workspace')}
                className="rounded-full bg-[#f5c518] px-5 py-2 text-xs font-semibold text-[#111216] hover:bg-[#ffd633]"
              >
                Open 3D Workspace
              </button>
            </div>

            {models.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.06] bg-[#1a1b21] p-12 text-center">
                <p className="text-sm font-medium text-zinc-300">No saved models in PostgreSQL yet</p>
                <p className="mt-1 text-xs text-zinc-500">
                  Upload a 2D component image or design a parametric enclosure in the 3D Workspace to create your first model.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {models.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectModel(m.id)}
                    className="group overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1a1b21] text-left hover:border-[#5c5ce6] transition-colors"
                  >
                    <div className="aspect-square w-full bg-[#14151b] overflow-hidden">
                      <img
                        src={m.previewImageDataUrl || m.sourceImageDataUrl || ''}
                        alt={m.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    </div>
                    <div className="p-3">
                      <p className="truncate text-xs font-semibold text-white">{m.title}</p>
                      <p className="mt-1 text-[11px] text-zinc-400 font-mono-tabular">
                        {m.topologyType} · {m.facesCount.toLocaleString()} faces
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </main>
      ) : (
        <main className="relative flex flex-1 min-h-0 gap-2.5 p-2.5 overflow-hidden">
          {/* Far-Left Navigation Rail */}
          <LeftRail
            activeTool={activeRailTool}
            onSelectTool={(tool) => {
              setActiveRailTool(tool);
              if (tool === 'project') {
                if (!user) setAuthModalOpen(true);
                else setProjectModalOpen(true);
              } else if (tool === 'image') {
                setSettings((s) => ({ ...s, inputTab: 'single_image' }));
                setMobileLeftOpen(true);
              }
            }}
            onOpenSettings={() => setSettingsModalOpen(true)}
          />

          {/* Left Generate Panel (Desktop static, Mobile slide-over) */}
          <div
            className={`${
              mobileLeftOpen
                ? 'fixed inset-y-[52px] left-0 z-30 flex w-[290px] bg-[#0e0f13] p-2 shadow-2xl'
                : 'hidden'
            } lg:static lg:flex lg:p-0 lg:bg-transparent`}
          >
            <GeneratePanel
              settings={settings}
              onChangeSettings={setSettings}
              uploadedImageDataUrl={uploadedImageDataUrl}
              uploadedTitle={uploadedTitle}
              onUploadImageFile={handleUploadImageFile}
              onClearUploadedImage={() => {
                setUploadedImageDataUrl(null);
                setUploadedTitle('');
                setAiAnalysisSummary(null);
                setDrawingValidationError(null);
              }}
              onChangeTitle={setUploadedTitle}
              parametricConfig={parametricConfig}
              onChangeParametricConfig={setParametricConfig}
              isGenerating={phase === 'generating'}
              onGenerate={handleGenerate}
              aiAnalysisSummary={aiAnalysisSummary}
              drawingValidationError={drawingValidationError}
              onRunAiAnalysis={handleRunAiAnalysis}
              isAnalyzingAi={isAnalyzingAi}
            />
          </div>

          {/* Center 3D Viewport */}
          <div className="relative flex-1 min-w-0 min-h-0">
            <ThreeViewport
              ref={viewportRef}
              phase={phase}
              pointCloudData={pointCloudData}
              generationProgress={generationProgress}
              generationStageText={generationStageText}
              meshGroup={meshGroup}
              topologyStats={topologyStats}
              shadingMode={shadingMode}
              materialPreset={materialPreset}
              roughness={roughness}
              metalness={metalness}
              wireframeOverlay={wireframeOverlay}
              printBedVisible={printBedVisible}
              studioLightIntensity={studioLightIntensity}
              explodeFactor={explodeFactor}
              hiddenPartNames={hiddenPartNames}
            />

            <ViewportOverlays
              phase={phase}
              sourceThumbUrl={activeModel?.sourceImageDataUrl || uploadedImageDataUrl}
              shadingMode={shadingMode}
              onChangeShadingMode={(mode) => {
                pushUndoSnapshot();
                setShadingMode(mode);
                syncModelPatch({ shadingMode: mode });
              }}
              materialPreset={materialPreset}
              onChangeMaterialPreset={(preset) => {
                pushUndoSnapshot();
                setMaterialPreset(preset);
                syncModelPatch({ materialPreset: preset });
              }}
              roughness={roughness}
              metalness={metalness}
              onChangeRoughness={(val) => {
                setRoughness(val);
                syncModelPatch({ roughness: val });
              }}
              onChangeMetalness={(val) => {
                setMetalness(val);
                syncModelPatch({ metalness: val });
              }}
              explodeFactor={explodeFactor}
              onChangeExplodeFactor={(val) => {
                pushUndoSnapshot();
                setExplodeFactor(val);
              }}
              hasMultipleParts={(topologyStats?.parts.length ?? 0) > 1}
              wireframeOverlay={wireframeOverlay}
              onToggleWireframe={() => setWireframeOverlay((v) => !v)}
              printBedVisible={printBedVisible}
              onTogglePrintBed={() => setPrintBedVisible((v) => !v)}
              studioLightIntensity={studioLightIntensity}
              onChangeStudioLight={setStudioLightIntensity}
              isFavorite={Boolean(activeModel?.isFavorite)}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onFreeRetry={() => {
                if (uploadedImageDataUrl || settings.inputTab === 'parametric') {
                  handleGenerate();
                } else {
                  setMobileLeftOpen(true);
                  showToast('Upload a 2D image or choose Parametric mode to retry.');
                }
              }}
              onSnapshot={handleSnapshot}
              onOpenShortcuts={() => setHelpModalOpen(true)}
              onOpenHistory={() => handleOpenHistoryOrComments('history')}
              onOpenPrintability={() => setPrintabilityModalOpen(true)}
              onToggleFavorite={handleToggleFavorite}
              onShare={async () => {
                const url = window.location.href;
                await navigator.clipboard?.writeText(url).catch(() => {});
                showToast('Workspace link copied to clipboard');
              }}
              onOpenComments={() => handleOpenHistoryOrComments('comments')}
              onDownloadStl={() => {
                void handleExport('stl', currentUnitScaleMm);
              }}
              onDownload3mf={() => {
                void handleExport('3mf', currentUnitScaleMm);
              }}
              onOpenExport={() => setExportModalOpen(true)}
              onToggleSourcePreview={() => setSourceCompareOpen((v) => !v)}
            />

            {/* 2D Source Comparison Overlay */}
            {sourceCompareOpen && (activeModel?.sourceImageDataUrl || uploadedImageDataUrl) && (
              <div className="absolute left-4 bottom-28 z-30 w-44 rounded-xl border border-white/15 bg-[#1a1b21] p-2 shadow-2xl">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-zinc-300">2D Source</span>
                  <button
                    type="button"
                    onClick={() => setSourceCompareOpen(false)}
                    className="text-zinc-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <img
                  src={(activeModel?.sourceImageDataUrl || uploadedImageDataUrl)!}
                  alt="2D Reference"
                  referrerPolicy="no-referrer"
                  className="h-32 w-full rounded-lg bg-white object-contain"
                />
              </div>
            )}
          </div>

          {/* Right Assets / Property Panel (Desktop static, Mobile slide-over) */}
          <div
            className={`${
              mobileRightOpen
                ? 'fixed inset-y-[52px] right-0 z-30 flex w-[286px] bg-[#0e0f13] p-2 shadow-2xl'
                : 'hidden'
            } lg:static lg:flex lg:p-0 lg:bg-transparent`}
          >
            <RightPanel
              activeTab={rightTab}
              onChangeTab={setRightTab}
              models={models}
              activeModel={activeModel}
              topologyStats={topologyStats}
              isGenerating={phase === 'generating'}
              generatingElapsedSec={generatingElapsedSec}
              onCancelGeneration={() => {
                cancelGenRef.current = true;
              }}
              onSelectModel={handleSelectModel}
              onUpload3DFile={handleUpload3DFile}
              favoritesOnly={favoritesOnly}
              onToggleFavoritesOnly={() => setFavoritesOnly((v) => !v)}
              topologyFilter={topologyFilter}
              onChangeTopologyFilter={setTopologyFilter}
              onBatchDeleteModels={async (ids) => {
                if (!user) {
                  setAuthModalOpen(true);
                  return;
                }
                try {
                  await batchDeleteModels(ids);
                  if (activeModel && ids.includes(activeModel.id)) {
                    setActiveModel(null);
                    setMeshGroup(null);
                    setPhase('empty');
                  }
                  await loadModelsList();
                  showToast(`Deleted ${ids.length} model(s)`);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
                }
              }}
              onRenameModel={async (id, title) => {
                await syncModelPatch({ title, saveVersionLabel: 'Renamed model' });
                showToast('Model renamed');
              }}
              hiddenPartNames={hiddenPartNames}
              onTogglePartVisibility={(partName) => {
                setHiddenPartNames((prev) =>
                  prev.includes(partName)
                    ? prev.filter((p) => p !== partName)
                    : [...prev, partName],
                );
              }}
              isLoadingModels={isLoadingModels}
            />
          </div>
        </main>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-2xl ${
            toast.kind === 'error'
              ? 'border-red-500/40 bg-red-950/90 text-red-100'
              : 'border-white/15 bg-[#1e2028] text-zinc-100'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Modals */}
      {authModalOpen && (
        <AuthModal
          onClose={() => setAuthModalOpen(false)}
          onLogin={handleLogin}
          onRegister={handleRegister}
        />
      )}

      {exportModalOpen && meshGroup && (
        <ExportModal
          modelTitle={activeModel?.title || uploadedTitle || 'ProtoMesh_Component'}
          facesCount={topologyStats?.faces ?? 0}
          defaultScaleMm={currentUnitScaleMm}
          onClose={() => setExportModalOpen(false)}
          onExport={handleExport}
        />
      )}

      {printabilityModalOpen && printReport && (
        <PrintabilityModal
          report={printReport}
          onClose={() => setPrintabilityModalOpen(false)}
        />
      )}

      {projectModalOpen && (
        <ProjectModal
          projects={projects}
          activeProjectId={activeProjectId}
          onSelectProject={setActiveProjectId}
          onCreateProject={async (name, description) => {
            const { project } = await createProject({ name, description });
            setProjects((prev) => [project, ...prev]);
            setActiveProjectId(project.id);
            showToast(`Project "${project.name}" created`);
          }}
          onClose={() => setProjectModalOpen(false)}
        />
      )}

      {historyCommentsMode && (
        <HistoryCommentsModal
          mode={historyCommentsMode}
          versions={modelVersions}
          comments={modelComments}
          onRestoreVersion={(v) => {
            setShadingMode(
              v.snapshotJson.shadingMode === 'clay' || v.snapshotJson.shadingMode === 'normal'
                ? v.snapshotJson.shadingMode
                : 'textured',
            );
            setMaterialPreset(
              (v.snapshotJson.materialPreset as typeof materialPreset) || 'original',
            );
            setRoughness(v.snapshotJson.roughness);
            setMetalness(v.snapshotJson.metalness);
            showToast(`Restored "${v.label}"`);
          }}
          onPostComment={async (body) => {
            if (!user) {
              setAuthModalOpen(true);
              return;
            }
            if (!activeModel) return;
            const { comment } = await addModelComment(activeModel.id, body);
            setModelComments((prev) => [comment, ...prev]);
          }}
          onClose={() => setHistoryCommentsMode(null)}
        />
      )}

      {helpModalOpen && <HelpShortcutsModal onClose={() => setHelpModalOpen(false)} />}
      {settingsModalOpen && (
        <SettingsModal health={health} onClose={() => setSettingsModalOpen(false)} />
      )}
    </div>
  );
}
