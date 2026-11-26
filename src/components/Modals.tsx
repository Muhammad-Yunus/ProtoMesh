import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderPlus,
  History,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import type {
  HealthStatus,
  ModelCommentItem,
  ModelVersionItem,
  PrintabilityReport,
  ProjectItem,
} from '../types/protomesh.ts';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}

function ModalShell({
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-md',
}: ModalShellProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidthClass} rounded-2xl border border-white/10 bg-[#1a1b21] shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function AuthModal({
  onClose,
  onLogin,
  onRegister,
}: {
  onClose: () => void;
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (email: string, displayName: string, password: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (tab === 'login') {
        await onLogin(email, password);
      } else {
        await onRegister(email, displayName, password);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title="ProtoMesh Account" onClose={onClose}>
      <div className="grid grid-cols-2 rounded-full bg-[#111217] p-1 mb-4 border border-white/[0.06]">
        <button
          type="button"
          onClick={() => {
            setTab('login');
            setError(null);
          }}
          className={`h-8 rounded-full text-xs font-semibold transition-colors ${
            tab === 'login' ? 'bg-white text-[#121318]' : 'text-zinc-400 hover:text-white'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('register');
            setError(null);
          }}
          className={`h-8 rounded-full text-xs font-semibold transition-colors ${
            tab === 'register' ? 'bg-white text-[#121318]' : 'text-zinc-400 hover:text-white'
          }`}
        >
          Create Account
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {tab === 'register' && (
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Display Name</label>
            <input
              type="text"
              required
              minLength={2}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Alex Studio"
              className="w-full rounded-xl bg-[#121318] border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5c5ce6]"
            />
          </div>
        )}
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="engineer@company.com"
            className="w-full rounded-xl bg-[#121318] border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5c5ce6]"
          />
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Password</label>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className="w-full rounded-xl bg-[#121318] border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5c5ce6]"
          />
        </div>

        {error && (
          <div className="rounded-xl bg-red-500/15 border border-red-500/30 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="h-10 w-full rounded-full bg-[#f5c518] text-xs font-semibold text-[#111216] hover:bg-[#ffd633] disabled:opacity-50 transition-colors"
        >
          {loading ? 'Processing...' : tab === 'login' ? 'Sign In' : 'Create Workspace Account'}
        </button>
      </form>
    </ModalShell>
  );
}

export function ExportModal({
  modelTitle,
  facesCount,
  defaultScaleMm = 45,
  onClose,
  onExport,
}: {
  modelTitle: string;
  facesCount: number;
  defaultScaleMm?: number;
  onClose: () => void;
  onExport: (format: 'glb' | 'stl' | '3mf' | 'obj', scaleMm: number) => Promise<void>;
}) {
  const [format, setFormat] = useState<'glb' | 'stl' | '3mf' | 'obj'>('stl');
  const [scaleMm, setScaleMm] = useState(Number(defaultScaleMm.toFixed(1)));
  const [exporting, setExporting] = useState(false);

  const handleDownload = async () => {
    setExporting(true);
    try {
      await onExport(format, scaleMm);
      onClose();
    } finally {
      setExporting(false);
    }
  };

  return (
    <ModalShell title="Export 3D Model" onClose={onClose}>
      <div className="space-y-4 text-xs">
        <div className="rounded-xl bg-[#14151b] p-3 border border-white/[0.06]">
          <p className="font-medium text-white truncate">{modelTitle}</p>
          <p className="mt-0.5 text-[11px] text-zinc-400 font-mono-tabular">
            {facesCount.toLocaleString()} faces ready for export
          </p>
        </div>

        <div>
          <label className="block text-zinc-400 mb-2">Select Format</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                { id: 'stl', label: 'STL', desc: '3D Print Binary' },
                { id: '3mf', label: '3MF', desc: 'Multi-Part Color' },
                { id: 'glb', label: 'GLB', desc: 'PBR + Texture' },
                { id: 'obj', label: 'OBJ', desc: 'CAD Universal' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFormat(opt.id)}
                className={`rounded-xl border p-2.5 text-left transition-colors ${
                  format === opt.id
                    ? 'border-[#5c5ce6] bg-[#5c5ce6]/15 text-white'
                    : 'border-white/10 bg-[#14151b] text-zinc-300 hover:border-white/25'
                }`}
              >
                <p className="font-semibold text-xs">{opt.label}</p>
                <p className="mt-0.5 text-[10px] text-zinc-400">{opt.desc}</p>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <span className="text-zinc-400">Export Scale Factor (mm/unit)</span>
            <span className="font-mono-tabular text-white">{scaleMm} mm</span>
          </div>
          <input
            type="range"
            min={10}
            max={150}
            step={0.5}
            value={scaleMm}
            onChange={(e) => setScaleMm(Number(e.target.value))}
            className="w-full accent-[#5c5ce6]"
          />
        </div>

        <button
          type="button"
          onClick={handleDownload}
          disabled={exporting}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#5c5ce6] text-xs font-semibold text-white hover:bg-[#6d6df2] disabled:opacity-50 transition-colors"
        >
          <Download className="h-4 w-4" />
          <span>{exporting ? 'Packaging Geometry...' : `Download .${format.toUpperCase()}`}</span>
        </button>
      </div>
    </ModalShell>
  );
}

export function PrintabilityModal({
  report,
  onClose,
}: {
  report: PrintabilityReport;
  onClose: () => void;
}) {
  return (
    <ModalShell title="Topology & 3D Printability Check" onClose={onClose}>
      <div className="space-y-4 text-xs">
        <div
          className={`flex items-center gap-2.5 rounded-xl border p-3 ${
            report.isPrintable
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          {report.isPrintable ? (
            <CheckCircle2 className="h-5 w-5 shrink-0" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0" />
          )}
          <div>
            <p className="font-semibold">
              {report.isPrintable ? 'Manifold & Slicer Ready' : 'Review Recommended Before Slicing'}
            </p>
            <p className="text-[11px] opacity-85">
              {report.isWatertight
                ? 'Watertight closed solid (0 boundary edges)'
                : `${report.boundaryEdges} open boundary edges found`}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-[#14151b] p-3 border border-white/[0.06]">
            <p className="text-[11px] text-zinc-400">Bounding Box</p>
            <p className="mt-1 font-mono-tabular text-xs font-semibold text-white">
              {report.dimensionsMm.x} × {report.dimensionsMm.y} × {report.dimensionsMm.z} mm
            </p>
          </div>
          <div className="rounded-xl bg-[#14151b] p-3 border border-white/[0.06]">
            <p className="text-[11px] text-zinc-400">Est. Material Volume</p>
            <p className="mt-1 font-mono-tabular text-xs font-semibold text-white">
              {report.dimensionsMm.volumeCm3} cm³
            </p>
          </div>
          <div className="rounded-xl bg-[#14151b] p-3 border border-white/[0.06]">
            <p className="text-[11px] text-zinc-400">Min Wall Thickness</p>
            <p className="mt-1 font-mono-tabular text-xs font-semibold text-white">
              {report.minWallMm} mm
            </p>
          </div>
          <div className="rounded-xl bg-[#14151b] p-3 border border-white/[0.06]">
            <p className="text-[11px] text-zinc-400">Overhang (&gt;45°)</p>
            <p className="mt-1 font-mono-tabular text-xs font-semibold text-white">
              {report.overhangPercent}%
            </p>
          </div>
        </div>

        {report.warnings.length > 0 && (
          <div className="space-y-1.5">
            <p className="font-semibold text-amber-300">Warnings</p>
            {report.warnings.map((w) => (
              <p key={w} className="rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                {w}
              </p>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          <p className="font-semibold text-zinc-300">Slicing Recommendations</p>
          {report.recommendations.map((r) => (
            <p key={r} className="rounded-lg bg-[#14151b] px-3 py-2 text-[11px] text-zinc-300">
              {r}
            </p>
          ))}
        </div>
      </div>
    </ModalShell>
  );
}

export function ProjectModal({
  projects = [],
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onClose,
}: {
  projects: ProjectItem[];
  activeProjectId: number | null;
  onSelectProject: (id: number | null) => void;
  onCreateProject: (name: string, description: string) => Promise<void>;
  onClose: () => void;
}) {
  const safeProjects = Array.isArray(projects) ? projects : [];
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      await onCreateProject(name.trim(), description.trim());
      setName('');
      setDescription('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <ModalShell title="Projects & Workspaces" onClose={onClose}>
      <div className="space-y-4 text-xs">
        <div className="space-y-1.5 max-h-48 overflow-y-auto proto-scroll">
          <button
            type="button"
            onClick={() => {
              onSelectProject(null);
              onClose();
            }}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 border ${
              activeProjectId === null
                ? 'border-[#f5c518] bg-[#262317] text-[#f5c518]'
                : 'border-white/[0.06] bg-[#14151b] text-zinc-200'
            }`}
          >
            <span className="font-medium">All Workspace Assets</span>
          </button>
          {safeProjects.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelectProject(p.id);
                onClose();
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 border text-left ${
                activeProjectId === p.id
                  ? 'border-[#f5c518] bg-[#262317] text-[#f5c518]'
                  : 'border-white/[0.06] bg-[#14151b] text-zinc-200 hover:border-white/20'
              }`}
            >
              <div className="min-w-0">
                <p className="font-medium truncate">{p.name}</p>
                {p.description && (
                  <p className="text-[11px] opacity-70 truncate">{p.description}</p>
                )}
              </div>
            </button>
          ))}
        </div>

        <form onSubmit={handleCreate} className="border-t border-white/[0.06] pt-3 space-y-2.5">
          <p className="font-semibold text-zinc-300 flex items-center gap-1.5">
            <FolderPlus className="h-3.5 w-3.5 text-[#f5c518]" />
            <span>New Project</span>
          </p>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Sensor Enclosure Rev B"
            className="w-full rounded-xl bg-[#121318] border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5c5ce6]"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional engineering note..."
            className="w-full rounded-xl bg-[#121318] border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5c5ce6]"
          />
          <button
            type="submit"
            disabled={creating}
            className="h-9 w-full rounded-full bg-[#f5c518] text-xs font-semibold text-[#111216] hover:bg-[#ffd633] disabled:opacity-50"
          >
            {creating ? 'Creating...' : 'Create Project'}
          </button>
        </form>
      </div>
    </ModalShell>
  );
}

export function HistoryCommentsModal({
  mode,
  versions = [],
  comments = [],
  onRestoreVersion,
  onPostComment,
  onClose,
}: {
  mode: 'history' | 'comments';
  versions: ModelVersionItem[];
  comments: ModelCommentItem[];
  onRestoreVersion: (v: ModelVersionItem) => void;
  onPostComment: (body: string) => Promise<void>;
  onClose: () => void;
}) {
  const safeVersions = Array.isArray(versions) ? versions : [];
  const safeComments = Array.isArray(comments) ? comments : [];
  const [commentText, setCommentText] = useState('');
  const [posting, setPosting] = useState(false);

  const handlePost = async (e: FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setPosting(true);
    try {
      await onPostComment(commentText.trim());
      setCommentText('');
    } finally {
      setPosting(false);
    }
  };

  return (
    <ModalShell
      title={mode === 'history' ? 'Model Version History' : 'Engineering Notes & Comments'}
      onClose={onClose}
    >
      {mode === 'history' ? (
        <div className="space-y-2 max-h-72 overflow-y-auto proto-scroll text-xs">
          {safeVersions.length === 0 ? (
            <p className="py-6 text-center text-zinc-500">No saved version snapshots yet.</p>
          ) : (
            safeVersions.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between rounded-xl bg-[#14151b] border border-white/[0.06] p-3"
              >
                <div>
                  <p className="font-medium text-white flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-[#5c5ce6]" />
                    <span>{v.label}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400 font-mono-tabular">
                    {v.topologyType} · {v.facesCount.toLocaleString()} faces ·{' '}
                    {v.snapshotJson?.materialPreset ?? 'original'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onRestoreVersion(v);
                    onClose();
                  }}
                  className="rounded-lg bg-[#262733] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#5c5ce6]"
                >
                  Restore
                </button>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-3 text-xs">
          <div className="space-y-2 max-h-60 overflow-y-auto proto-scroll">
            {safeComments.length === 0 ? (
              <p className="py-6 text-center text-zinc-500">
                No notes yet. Add a tolerance or finish note below.
              </p>
            ) : (
              safeComments.map((c) => (
                <div key={c.id} className="rounded-xl bg-[#14151b] border border-white/[0.06] p-3">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
                      <MessageSquare className="h-3 w-3 text-[#f5c518]" />
                      {c.authorName || 'Engineer'}
                    </span>
                    <span className="text-[10px] text-zinc-500">
                      {new Date(c.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-zinc-300 leading-relaxed">{c.body}</p>
                </div>
              ))
            )}
          </div>
          <form onSubmit={handlePost} className="flex gap-2">
            <input
              type="text"
              required
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Add engineering note..."
              className="flex-1 rounded-xl bg-[#121318] border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5c5ce6]"
            />
            <button
              type="submit"
              disabled={posting}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#5c5ce6] text-white hover:bg-[#6d6df2] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </ModalShell>
  );
}

export function HelpShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell title="ProtoMesh Guide & Controls" onClose={onClose}>
      <div className="space-y-3 text-xs text-zinc-300">
        <div className="rounded-xl bg-[#14151b] border border-white/[0.06] p-3 space-y-1.5">
          <p className="font-semibold text-white">1. 2D Technical Drawing → Point Cloud → 3D CAD</p>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Upload a 2D engineering technical drawing of an electronic casing (orthographic views + mm dimensions), or build in Parametric mode. ProtoMesh validates the CAD sheet, extracts millimeter geometry, and builds a watertight 3D assembly.
          </p>
        </div>
        <div className="rounded-xl bg-[#14151b] border border-white/[0.06] p-3 space-y-1.5">
          <p className="font-semibold text-white">2. Viewport Navigation</p>
          <div className="grid grid-cols-2 gap-1.5 text-[11px] text-zinc-400">
            <span>Left Drag: Orbit 360°</span>
            <span>Right Drag: Pan View</span>
            <span>Scroll Wheel: Zoom</span>
            <span>Click X / Y / Z: Snap Axis</span>
          </div>
        </div>
        <div className="rounded-xl bg-[#14151b] border border-white/[0.06] p-3 space-y-1.5">
          <p className="font-semibold text-white">3. Topology & Export</p>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Toggle the Grid icon for wireframe topology, run Check Printability for manifold & overhang diagnostics, and Export as binary GLB, STL, 3MF, or OBJ.
          </p>
        </div>
      </div>
    </ModalShell>
  );
}

export function SettingsModal({
  health,
  onClose,
}: {
  health: HealthStatus | null;
  onClose: () => void;
}) {
  return (
    <ModalShell title="Workspace Configuration" onClose={onClose}>
      <div className="space-y-3 text-xs">
        <div className="rounded-xl bg-[#14151b] border border-white/[0.06] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-zinc-400">PostgreSQL Database</span>
            <span
              className={`font-medium ${
                health?.dbConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {health?.dbConnected ? 'Connected' : 'Check DB_HOST / DB_USER / DB_PASSWORD'}
            </span>
          </div>
          {!health?.dbConnected && health?.dbError && (
            <p className="text-[11px] text-amber-300 leading-snug">{health.dbError}</p>
          )}
          <div className="flex items-center justify-between">
            <span className="text-zinc-400">AI Depth Assist</span>
            <span className="text-zinc-200">
              {health?.geminiConfigured ? 'Gemini Enabled' : 'Local CV Reconstruction'}
            </span>
          </div>
        </div>
        <p className="text-[11px] text-zinc-500 leading-relaxed">
          All generated meshes, topology telemetry, projects, and user accounts are stored directly in PostgreSQL via Drizzle ORM.
        </p>
      </div>
    </ModalShell>
  );
}
