import { useRef, useState } from 'react';
import {
  ArrowUp,
  Box,
  ChevronDown,
  ChevronRight,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  ImagePlus,
  Images,
  Lightbulb,
  Lock,
  PenTool,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { GenerationSettings } from '../types/protomesh.ts';
import type { ReconstructionParams } from '../db/schema.ts';

interface GeneratePanelProps {
  settings: GenerationSettings;
  onChangeSettings: (next: GenerationSettings) => void;
  uploadedImageDataUrl: string | null;
  uploadedTitle: string;
  onUploadImageFile: (file: File) => void;
  onClearUploadedImage: () => void;
  onChangeTitle: (title: string) => void;
  parametricConfig: NonNullable<ReconstructionParams['parametricShape']>;
  onChangeParametricConfig: (next: NonNullable<ReconstructionParams['parametricShape']>) => void;
  isGenerating: boolean;
  onGenerate: () => void;
  aiAnalysisSummary: string | null;
  drawingValidationError?: string | null;
  onRunAiAnalysis: () => void;
  isAnalyzingAi: boolean;
}

export function GeneratePanel({
  settings,
  onChangeSettings,
  uploadedImageDataUrl,
  uploadedTitle,
  onUploadImageFile,
  onClearUploadedImage,
  onChangeTitle,
  parametricConfig,
  onChangeParametricConfig,
  isGenerating,
  onGenerate,
  aiAnalysisSummary,
  drawingValidationError,
  onRunAiAnalysis,
  isAnalyzingAi,
}: GeneratePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [geomExpanded, setGeomExpanded] = useState(false);
  const [showTips, setShowTips] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return;
    onUploadImageFile(file);
  };

  return (
    <section className="flex h-full w-full lg:w-[282px] shrink-0 flex-col rounded-2xl bg-[#1a1b21] border border-white/[0.06] p-3.5 overflow-hidden">
      {/* Panel Header */}
      <div className="flex items-center gap-1.5 mb-3">
        <Sparkles className="h-4 w-4 text-zinc-200" />
        <h1 className="text-[14px] font-semibold text-white">Generate</h1>
      </div>

      {/* HD Model / Smart Mesh Segmented Toggle */}
      <div className="grid grid-cols-2 rounded-full bg-[#111217] p-1 mb-3 border border-white/[0.05]">
        <button
          type="button"
          onClick={() =>
            onChangeSettings({
              ...settings,
              mode: 'hd_model',
            })
          }
          className={`h-8 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
            settings.mode === 'hd_model'
              ? 'bg-white text-[#121318] shadow-sm'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          HD Model
        </button>
        <button
          type="button"
          onClick={() =>
            onChangeSettings({
              ...settings,
              mode: 'smart_mesh',
            })
          }
          className={`flex h-8 items-center justify-center gap-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
            settings.mode === 'smart_mesh'
              ? 'bg-white text-[#121318] shadow-sm'
              : 'text-zinc-300 hover:text-white'
          }`}
        >
          <span>Smart Mesh</span>
          <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm bg-amber-500/20 text-amber-400">
            <ArrowUp className="h-2.5 w-2.5" />
          </span>
        </button>
      </div>

      {/* Scrollable Inner Form Area */}
      <div className="flex-1 overflow-y-auto proto-scroll pr-0.5 space-y-3">
        {/* Purple-Outlined Input Container (Matching Screenshots 1–4) */}
        <div className="rounded-2xl border border-[#4c4296]/80 bg-[#14151b] p-2.5">
          {/* 4 Input Mode Icon Tabs */}
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#20212a] p-1 mb-2.5">
            <button
              type="button"
              onClick={() => onChangeSettings({ ...settings, inputTab: 'single_image' })}
              title="Single 2D Image"
              className={`flex h-7 items-center justify-center rounded-lg transition-colors ${
                settings.inputTab === 'single_image'
                  ? 'bg-white text-[#121318]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <ImageIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeSettings({ ...settings, inputTab: 'multi_view' })}
              title="Multi-Angle Enclosure Mode"
              className={`flex h-7 items-center justify-center rounded-lg transition-colors ${
                settings.inputTab === 'multi_view'
                  ? 'bg-white text-[#121318]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Box className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeSettings({ ...settings, inputTab: 'batch_ref' })}
              title="Reference Blueprint / Relief"
              className={`flex h-7 items-center justify-center rounded-lg transition-colors ${
                settings.inputTab === 'batch_ref'
                  ? 'bg-white text-[#121318]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Images className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeSettings({ ...settings, inputTab: 'parametric' })}
              title="Parametric Enclosure Builder"
              className={`flex h-7 items-center justify-center rounded-lg transition-colors ${
                settings.inputTab === 'parametric'
                  ? 'bg-white text-[#121318]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <PenTool className="h-4 w-4" />
            </button>
          </div>

          {/* Upload Zone or Parametric Form */}
          {settings.inputTab !== 'parametric' ? (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0])}
              />

              {uploadedImageDataUrl ? (
                <div className="relative overflow-hidden rounded-xl bg-white p-1.5">
                  <img
                    src={uploadedImageDataUrl}
                    alt={uploadedTitle || 'Uploaded 2D component'}
                    referrerPolicy="no-referrer"
                    className="h-[190px] w-full rounded-lg object-contain bg-white"
                  />
                  <button
                    type="button"
                    onClick={onClearUploadedImage}
                    title="Remove uploaded image"
                    className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white hover:bg-red-600 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    handleFilePick(e.dataTransfer.files?.[0]);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`relative flex h-[200px] cursor-pointer flex-col items-center justify-between rounded-xl bg-checkerboard p-3 text-center transition-colors border ${
                    dragOver ? 'border-[#f5c518]' : 'border-white/[0.06] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowTips((v) => !v);
                    }}
                    title="2D Capture Tips"
                    className="self-end text-zinc-400 hover:text-[#f5c518] transition-colors"
                  >
                    <Lightbulb className="h-4 w-4" />
                  </button>

                  <div className="flex flex-col items-center">
                    <ImagePlus className="h-6 w-6 text-zinc-300 mb-1.5" />
                    <span className="text-xs font-medium text-zinc-200">
                      Upload Technical Drawing
                    </span>
                    <span className="mt-0.5 text-[11px] text-zinc-500">
                      2D CAD Sheet · PNG/JPG/WEBP ≤ 20MB
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChangeSettings({ ...settings, inputTab: 'parametric' });
                    }}
                    className="flex items-center gap-0.5 text-xs font-medium text-zinc-300 hover:text-white transition-colors"
                  >
                    <span>Or Build Parametric Box</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {showTips && (
                <div className="mt-2 rounded-lg bg-[#20212a] p-2.5 text-[11px] text-zinc-300 leading-relaxed">
                  Requires a 2D engineering / technical drawing of an electronic casing (orthographic views, mm dimensions, title block, cutouts). Casual photos without technical CAD drawings are rejected.
                </div>
              )}

              {drawingValidationError && (
                <div className="mt-2 rounded-lg border border-red-500/40 bg-red-950/60 px-2.5 py-2 text-[11px] text-red-200 leading-snug">
                  {drawingValidationError}
                </div>
              )}

              {uploadedImageDataUrl && (
                <div className="mt-2 space-y-1.5">
                  <input
                    type="text"
                    value={uploadedTitle}
                    onChange={(e) => onChangeTitle(e.target.value)}
                    placeholder="Electronic casing title..."
                    className="w-full rounded-lg bg-[#20212a] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#5c5ce6]"
                  />
                  <button
                    type="button"
                    onClick={onRunAiAnalysis}
                    disabled={isAnalyzingAi}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#232431] px-2.5 py-1.5 text-[11px] font-medium text-indigo-300 hover:bg-[#2c2e3e] disabled:opacity-50 transition-colors"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>{isAnalyzingAi ? 'Reading CAD Dimensions...' : 'Read Drawing & Dimensions'}</span>
                  </button>
                  {aiAnalysisSummary && (
                    <p className="rounded-lg bg-indigo-500/10 px-2 py-1.5 text-[11px] text-indigo-200 leading-snug">
                      {aiAnalysisSummary}
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Component Type</label>
                <select
                  value={parametricConfig.kind}
                  onChange={(e) =>
                    onChangeParametricConfig({
                      ...parametricConfig,
                      kind: e.target.value as typeof parametricConfig.kind,
                    })
                  }
                  className="w-full rounded-lg bg-[#20212a] px-2.5 py-1.5 text-xs text-white border border-white/10 focus:outline-none"
                >
                  <option value="din_enclosure">DIN-Rail Electronic Enclosure</option>
                  <option value="project_box">Flanged Project Box</option>
                  <option value="heatsink">Extruded Aluminum Heatsink</option>
                  <option value="mounting_bracket">L-Bracket Mount</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="block text-[10px] text-zinc-400 mb-0.5">W (mm)</label>
                  <input
                    type="number"
                    min={20}
                    max={300}
                    value={parametricConfig.widthMm}
                    onChange={(e) =>
                      onChangeParametricConfig({
                        ...parametricConfig,
                        widthMm: Number(e.target.value) || 80,
                      })
                    }
                    className="w-full rounded-lg bg-[#20212a] px-2 py-1 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 mb-0.5">H (mm)</label>
                  <input
                    type="number"
                    min={20}
                    max={300}
                    value={parametricConfig.heightMm}
                    onChange={(e) =>
                      onChangeParametricConfig({
                        ...parametricConfig,
                        heightMm: Number(e.target.value) || 60,
                      })
                    }
                    className="w-full rounded-lg bg-[#20212a] px-2 py-1 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 mb-0.5">D (mm)</label>
                  <input
                    type="number"
                    min={10}
                    max={200}
                    value={parametricConfig.depthMm}
                    onChange={(e) =>
                      onChangeParametricConfig({
                        ...parametricConfig,
                        depthMm: Number(e.target.value) || 35,
                      })
                    }
                    className="w-full rounded-lg bg-[#20212a] px-2 py-1 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[10px] text-zinc-400 mb-0.5">Terminal Rows</label>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={parametricConfig.holeRows}
                    onChange={(e) =>
                      onChangeParametricConfig({
                        ...parametricConfig,
                        holeRows: Math.min(3, Math.max(1, Number(e.target.value) || 2)),
                      })
                    }
                    className="w-full rounded-lg bg-[#20212a] px-2 py-1 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 mb-0.5">Holes / Fins</label>
                  <input
                    type="number"
                    min={4}
                    max={18}
                    value={parametricConfig.ventSlots}
                    onChange={(e) =>
                      onChangeParametricConfig({
                        ...parametricConfig,
                        ventSlots: Math.min(18, Math.max(4, Number(e.target.value) || 12)),
                      })
                    }
                    className="w-full rounded-lg bg-[#20212a] px-2 py-1 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* General Settings */}
        <div className="pt-1 space-y-2.5">
          <p className="text-xs font-medium text-zinc-300">General Settings</p>

          {/* Geometry & Texture Expandable Button */}
          <div className="rounded-xl bg-[#22232b] border border-white/[0.04]">
            <button
              type="button"
              onClick={() => setGeomExpanded((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors"
            >
              <span>Geometry & Texture</span>
              <ChevronRight
                className={`h-4 w-4 text-zinc-400 transition-transform ${
                  geomExpanded ? 'rotate-90' : ''
                }`}
              />
            </button>

            {geomExpanded && (
              <div className="border-t border-white/[0.06] px-3 py-2.5 space-y-2.5 text-xs">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-400">2D→3D Engine</span>
                    <div className="flex rounded-md bg-[#15161c] p-0.5">
                      {(
                        [
                          { id: 'casing_cad', label: 'Casing CAD' },
                          { id: 'organic_relief', label: 'Relief' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onChangeSettings({ ...settings, reconstructionStyle: opt.id })
                          }
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            settings.reconstructionStyle === opt.id
                              ? 'bg-white text-[#121318]'
                              : 'text-zinc-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-400">Topology</span>
                    <div className="flex rounded-md bg-[#15161c] p-0.5">
                      {(['Triangle', 'Quad'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => onChangeSettings({ ...settings, topologyType: t })}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            settings.topologyType === t
                              ? 'bg-white text-[#121318]'
                              : 'text-zinc-400'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-zinc-400">Extrusion Depth</span>
                    <span className="font-mono-tabular text-zinc-200">
                      {settings.extrusionDepth.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.18}
                    max={1.1}
                    step={0.02}
                    value={settings.extrusionDepth}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, extrusionDepth: Number(e.target.value) })
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-zinc-400">Edge Bevel</span>
                    <span className="font-mono-tabular text-zinc-200">
                      {settings.bevelSize.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.02}
                    max={0.25}
                    step={0.01}
                    value={settings.bevelSize}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, bevelSize: Number(e.target.value) })
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-zinc-400">Smoothing Passes</span>
                    <span className="font-mono-tabular text-zinc-200">
                      {settings.smoothingPasses}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={settings.smoothingPasses}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, smoothingPasses: Number(e.target.value) })
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-zinc-400">Backdrop Cutoff</span>
                    <span className="font-mono-tabular text-zinc-200">
                      {Math.round(settings.bgThreshold * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.45}
                    step={0.01}
                    value={settings.bgThreshold}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, bgThreshold: Number(e.target.value) })
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Toggles Card */}
          <div className="rounded-xl bg-[#22232b] border border-white/[0.04] p-3 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-zinc-200">
                <span>Generate in Parts</span>
                <span title="Separates shell, side flange, and base plate for exploded inspection">
                  <HelpCircle className="h-3.5 w-3.5 text-zinc-500" />
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.generateInParts}
                onClick={() =>
                  onChangeSettings({ ...settings, generateInParts: !settings.generateInParts })
                }
                className={`relative h-5 w-9 rounded-full transition-colors ${
                  settings.generateInParts ? 'bg-[#5c5ce6]' : 'bg-[#363844]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    settings.generateInParts ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-zinc-200">
                <span>8K Texture</span>
                <span title="Upsamples PBR albedo & normal detail maps">
                  <HelpCircle className="h-3.5 w-3.5 text-zinc-500" />
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.texture8k}
                onClick={() => onChangeSettings({ ...settings, texture8k: !settings.texture8k })}
                className={`relative h-5 w-9 rounded-full transition-colors ${
                  settings.texture8k ? 'bg-[#5c5ce6]' : 'bg-[#363844]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    settings.texture8k ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="relative flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-zinc-200">
                <span>Privacy</span>
                <HelpCircle className="h-3.5 w-3.5 text-zinc-500" />
              </div>
              <button
                type="button"
                onClick={() => setPrivacyOpen((v) => !v)}
                className="flex items-center gap-1 text-zinc-200 hover:text-white"
              >
                {settings.privacy === 'public' ? (
                  <Globe className="h-3.5 w-3.5 text-zinc-300" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-amber-400" />
                )}
                <span className="capitalize">{settings.privacy}</span>
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
              </button>

              {privacyOpen && (
                <div className="absolute right-0 bottom-full mb-1.5 w-32 rounded-lg border border-white/10 bg-[#15161c] p-1 shadow-xl z-20">
                  {(['public', 'private'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        onChangeSettings({ ...settings, privacy: p });
                        setPrivacyOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs capitalize ${
                        settings.privacy === p
                          ? 'bg-[#5c5ce6] text-white'
                          : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      {p === 'public' ? (
                        <Globe className="h-3.5 w-3.5" />
                      ) : (
                        <Lock className="h-3.5 w-3.5" />
                      )}
                      <span>{p}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Yellow Generate CTA */}
      <div className="pt-3">
        <button
          type="button"
          onClick={onGenerate}
          disabled={isGenerating}
          className="h-11 w-full rounded-full bg-[#f5c518] text-[14px] font-semibold text-[#111216] hover:bg-[#ffd633] active:scale-[0.99] disabled:opacity-60 transition-all"
        >
          {isGenerating ? 'Generating...' : 'Generate'}
        </button>
      </div>
    </section>
  );
}
