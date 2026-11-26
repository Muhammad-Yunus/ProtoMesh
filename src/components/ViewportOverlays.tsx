import { useState } from 'react';
import {
  Box,
  Camera,
  Download,
  Grid3X3,
  HelpCircle,
  History,
  Layers,
  MessageSquare,
  Printer,
  Redo2,
  RotateCcw,
  ScanSearch,
  Share2,
  SlidersHorizontal,
  Star,
  Sun,
  Undo2,
} from 'lucide-react';

interface ViewportOverlaysProps {
  phase: 'empty' | 'generating' | 'ready';
  sourceThumbUrl: string | null;
  shadingMode: 'clay' | 'textured' | 'normal';
  onChangeShadingMode: (mode: 'clay' | 'textured' | 'normal') => void;
  materialPreset: 'original' | 'silver' | 'copper' | 'anodized' | 'mint';
  onChangeMaterialPreset: (preset: 'original' | 'silver' | 'copper' | 'anodized' | 'mint') => void;
  roughness: number;
  metalness: number;
  onChangeRoughness: (val: number) => void;
  onChangeMetalness: (val: number) => void;
  explodeFactor: number;
  onChangeExplodeFactor: (val: number) => void;
  hasMultipleParts: boolean;
  wireframeOverlay: boolean;
  onToggleWireframe: () => void;
  printBedVisible: boolean;
  onTogglePrintBed: () => void;
  studioLightIntensity: number;
  onChangeStudioLight: (val: number) => void;
  isFavorite: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFreeRetry: () => void;
  onSnapshot: () => void;
  onOpenShortcuts: () => void;
  onOpenHistory: () => void;
  onOpenPrintability: () => void;
  onToggleFavorite: () => void;
  onShare: () => void;
  onOpenComments: () => void;
  onDownloadStl: () => void;
  onDownload3mf: () => void;
  onOpenExport: () => void;
  onToggleSourcePreview: () => void;
}

export function ViewportOverlays({
  phase,
  sourceThumbUrl,
  shadingMode,
  onChangeShadingMode,
  materialPreset,
  onChangeMaterialPreset,
  roughness,
  metalness,
  onChangeRoughness,
  onChangeMetalness,
  explodeFactor,
  onChangeExplodeFactor,
  hasMultipleParts,
  wireframeOverlay,
  onToggleWireframe,
  printBedVisible,
  onTogglePrintBed,
  studioLightIntensity,
  onChangeStudioLight,
  isFavorite,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onFreeRetry,
  onSnapshot,
  onOpenShortcuts,
  onOpenHistory,
  onOpenPrintability,
  onToggleFavorite,
  onShare,
  onOpenComments,
  onDownloadStl,
  onDownload3mf,
  onOpenExport,
  onToggleSourcePreview,
}: ViewportOverlaysProps) {
  const [lightPopoverOpen, setLightPopoverOpen] = useState(false);
  const [materialPopoverOpen, setMaterialPopoverOpen] = useState(false);

  return (
    <>
      {/* Right Floating Vertical Tool Pill (Visible in all states, extra History icon when ready) */}
      <div className="absolute right-4 top-24 z-20 flex flex-col items-center gap-2.5">
        <div className="relative flex flex-col items-center gap-1 rounded-full bg-[#22232b] p-1.5 border border-white/[0.08] shadow-xl">
          <button
            type="button"
            onClick={() => {
              setLightPopoverOpen((v) => !v);
              setMaterialPopoverOpen(false);
            }}
            title="Studio Lighting Intensity"
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
              lightPopoverOpen ? 'bg-[#5c5ce6] text-white' : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <Sun className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onSnapshot}
            title="Capture PNG Snapshot"
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            <Camera className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleWireframe}
            title="Toggle Topology Wireframe"
            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
              wireframeOverlay
                ? 'bg-[#5c5ce6] text-white'
                : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <Grid3X3 className="h-4 w-4" />
          </button>

          {lightPopoverOpen && (
            <div className="absolute right-full mr-3 top-0 w-48 rounded-xl border border-white/10 bg-[#1a1b21] p-3 shadow-2xl">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="text-zinc-300 font-medium">Studio Light</span>
                <span className="font-mono-tabular text-zinc-400">
                  {Math.round(studioLightIntensity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={1.8}
                step={0.05}
                value={studioLightIntensity}
                onChange={(e) => onChangeStudioLight(Number(e.target.value))}
                className="w-full accent-[#f5c518]"
              />
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenShortcuts}
          title="Viewport Controls"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[#22232b] border border-white/[0.08] text-zinc-300 hover:text-white shadow-lg transition-colors"
        >
          <HelpCircle className="h-4 w-4" />
        </button>

        {phase === 'ready' && (
          <button
            type="button"
            onClick={onOpenHistory}
            title="Model Version History"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#22232b] border border-white/[0.08] text-zinc-300 hover:text-white shadow-lg transition-colors"
          >
            <History className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Bottom Floating Material & Action Bars (Screenshot 4) */}
      {phase === 'ready' && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-col items-center gap-2.5">
          {/* Row 1: Source Thumbnail + Material & Shading Pill */}
          <div className="pointer-events-auto relative flex items-center gap-2.5 max-w-full">
            {sourceThumbUrl && (
              <button
                type="button"
                onClick={onToggleSourcePreview}
                title="Compare 2D Source Image"
                className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-white p-0.5 shadow-lg hover:scale-105 transition-transform"
              >
                <img
                  src={sourceThumbUrl}
                  alt="Source 2D reference"
                  referrerPolicy="no-referrer"
                  className="h-full w-full rounded-lg object-contain"
                />
              </button>
            )}

            <div className="flex items-center gap-2 rounded-full bg-[#1d1e25] border border-white/[0.08] px-3 py-1.5 shadow-xl overflow-x-auto">
              {/* 3 Shading Mode Spheres */}
              <button
                type="button"
                onClick={() => onChangeShadingMode('clay')}
                title="Clay Matte Shading"
                className={`h-6 w-6 shrink-0 rounded-full transition-transform ${
                  shadingMode === 'clay' ? 'ring-2 ring-white scale-110' : 'opacity-80 hover:opacity-100'
                }`}
                style={{
                  background: 'radial-gradient(circle at 32% 30%, #ffffff 0%, #b5b5b5 68%, #6e6e73 100%)',
                }}
              />
              <button
                type="button"
                onClick={() => {
                  onChangeShadingMode('textured');
                  onChangeMaterialPreset('original');
                }}
                title="PBR Textured"
                className={`h-6 w-6 shrink-0 rounded-full transition-transform ${
                  shadingMode === 'textured' && materialPreset === 'original'
                    ? 'ring-2 ring-white scale-110'
                    : 'opacity-80 hover:opacity-100'
                }`}
                style={{
                  background: 'radial-gradient(circle at 32% 30%, #f5f5f5 0%, #6b7280 55%, #1f2937 100%)',
                }}
              />
              <button
                type="button"
                onClick={() => onChangeShadingMode('normal')}
                title="Surface Normal Map"
                className={`h-6 w-6 shrink-0 rounded-full transition-transform ${
                  shadingMode === 'normal' ? 'ring-2 ring-white scale-110' : 'opacity-80 hover:opacity-100'
                }`}
                style={{
                  background: 'radial-gradient(circle at 32% 30%, #60a5fa 0%, #a855f7 52%, #14b8a6 100%)',
                }}
              />

              {/* Sliders Popover Button */}
              <button
                type="button"
                onClick={() => {
                  setMaterialPopoverOpen((v) => !v);
                  setLightPopoverOpen(false);
                }}
                title="PBR Roughness, Metalness & Explode"
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors ${
                  materialPopoverOpen ? 'bg-[#5c5ce6] text-white' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>

              <span className="h-4 w-px bg-white/15 shrink-0" />

              {/* 4 Material Finish Spheres */}
              {(
                [
                  {
                    id: 'silver',
                    label: 'Brushed Silver',
                    bg: 'radial-gradient(circle at 32% 30%, #ffffff 0%, #9ca3af 65%, #4b5563 100%)',
                  },
                  {
                    id: 'copper',
                    label: 'Copper Alloy',
                    bg: 'radial-gradient(circle at 32% 30%, #fde68a 0%, #d97706 60%, #78350f 100%)',
                  },
                  {
                    id: 'anodized',
                    label: 'Dark Anodized',
                    bg: 'radial-gradient(circle at 32% 30%, #9ca3af 0%, #374151 62%, #111827 100%)',
                  },
                  {
                    id: 'mint',
                    label: 'Mint Polymer',
                    bg: 'radial-gradient(circle at 32% 30%, #a7f3d0 0%, #2dd4bf 65%, #0f766e 100%)',
                  },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onChangeShadingMode('textured');
                    onChangeMaterialPreset(preset.id);
                  }}
                  title={preset.label}
                  className={`h-6 w-6 shrink-0 rounded-full transition-transform ${
                    shadingMode === 'textured' && materialPreset === preset.id
                      ? 'ring-2 ring-[#f5c518] scale-110'
                      : 'opacity-85 hover:opacity-100'
                  }`}
                  style={{ background: preset.bg }}
                />
              ))}
            </div>

            {/* PBR & Exploded View Popover */}
            {materialPopoverOpen && (
              <div className="absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-64 rounded-xl border border-white/10 bg-[#1a1b21] p-3.5 shadow-2xl space-y-3 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-zinc-300">Roughness</span>
                    <span className="font-mono-tabular text-zinc-400">{roughness.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.02}
                    value={roughness}
                    onChange={(e) => onChangeRoughness(Number(e.target.value))}
                    className="w-full accent-[#5c5ce6]"
                  />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-zinc-300">Metalness</span>
                    <span className="font-mono-tabular text-zinc-400">{metalness.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={metalness}
                    onChange={(e) => onChangeMetalness(Number(e.target.value))}
                    className="w-full accent-[#5c5ce6]"
                  />
                </div>
                {hasMultipleParts && (
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-zinc-300">Exploded View</span>
                      <span className="font-mono-tabular text-zinc-400">
                        {Math.round(explodeFactor * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={explodeFactor}
                      onChange={(e) => onChangeExplodeFactor(Number(e.target.value))}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Row 2: Bottom Floating Action Dock */}
          <div className="pointer-events-auto flex max-w-full items-center gap-1 sm:gap-1.5 rounded-full bg-[#1a1b21] border border-white/[0.08] px-2.5 py-1.5 shadow-2xl overflow-x-auto">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-35 transition-colors"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-35 transition-colors"
            >
              <Redo2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onFreeRetry}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.07] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#f5c518]" />
              <span>Free Retry</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeExplodeFactor(explodeFactor > 0 ? 0 : 0.65)}
              title={hasMultipleParts ? 'Toggle Exploded Parts' : 'Toggle Topology Wireframe'}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                explodeFactor > 0
                  ? 'bg-[#5c5ce6] text-white'
                  : 'text-zinc-300 hover:bg-white/[0.07]'
              }`}
            >
              {hasMultipleParts ? <Layers className="h-4 w-4" /> : <Box className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onTogglePrintBed}
              className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                printBedVisible
                  ? 'bg-white/15 text-white'
                  : 'text-zinc-200 hover:bg-white/[0.07]'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>3D Print</span>
            </button>

            <button
              type="button"
              onClick={onOpenPrintability}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#272832] px-3 text-xs font-medium text-zinc-100 hover:bg-[#323442] transition-colors whitespace-nowrap"
            >
              <ScanSearch className="h-3.5 w-3.5" />
              <span>Check Printability</span>
            </button>

            <button
              type="button"
              onClick={onToggleFavorite}
              title="Favorite Model"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                isFavorite ? 'text-[#f5c518]' : 'text-zinc-300 hover:bg-white/[0.07]'
              }`}
            >
              <Star className={`h-4 w-4 ${isFavorite ? 'fill-[#f5c518]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onShare}
              title="Copy Share Link"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/[0.07] hover:text-white transition-colors"
            >
              <Share2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onOpenComments}
              title="Notes & Comments"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/[0.07] hover:text-white transition-colors"
            >
              <MessageSquare className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onDownloadStl}
              title="Direct Download Binary STL"
              className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#272832] border border-white/[0.08] px-3 text-xs font-semibold text-zinc-100 hover:bg-[#323442] hover:border-white/20 transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-[#f5c518]" />
              <span>STL</span>
            </button>

            <button
              type="button"
              onClick={onDownload3mf}
              title="Direct Download Multi-Part 3MF"
              className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#272832] border border-white/[0.08] px-3 text-xs font-semibold text-zinc-100 hover:bg-[#323442] hover:border-white/20 transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" />
              <span>3MF</span>
            </button>

            <button
              type="button"
              onClick={onOpenExport}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#5c5ce6] px-4 text-xs font-semibold text-white hover:bg-[#6d6df2] transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
