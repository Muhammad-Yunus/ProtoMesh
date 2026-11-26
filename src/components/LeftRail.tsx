import { Box, ChevronDown, Image as ImageIcon, SlidersHorizontal, Sparkles } from 'lucide-react';

interface LeftRailProps {
  activeTool: 'image' | 'model' | 'project';
  onSelectTool: (tool: 'image' | 'model' | 'project') => void;
  onOpenSettings: () => void;
}

export function LeftRail({ activeTool, onSelectTool, onOpenSettings }: LeftRailProps) {
  return (
    <aside className="hidden lg:flex w-[60px] shrink-0 flex-col items-center justify-between rounded-2xl bg-[#14151b] py-3 border border-white/[0.05]">
      <div className="flex w-full flex-col items-center gap-2 px-1.5">
        <button
          type="button"
          onClick={() => onSelectTool('image')}
          className={`flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[11px] font-medium transition-colors ${
            activeTool === 'image'
              ? 'bg-[#23242b] text-[#f5c518]'
              : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
          }`}
        >
          <ImageIcon className="h-[18px] w-[18px]" />
          <span>Image</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('model')}
          className={`flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[11px] font-medium transition-colors ${
            activeTool === 'model'
              ? 'bg-[#23242b] text-[#f5c518]'
              : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
          }`}
        >
          <Sparkles className="h-[18px] w-[18px]" />
          <span>Model</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('project')}
          className={`flex w-full flex-col items-center justify-center gap-0.5 rounded-xl py-2.5 text-[11px] font-medium transition-colors ${
            activeTool === 'project'
              ? 'bg-[#23242b] text-[#f5c518]'
              : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
          }`}
        >
          <Box className="h-[18px] w-[18px]" />
          <span>Project</span>
          <ChevronDown className="h-3 w-3 opacity-70" />
        </button>
      </div>

      <div className="w-full px-1.5">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 transition-colors"
        >
          <SlidersHorizontal className="h-[18px] w-[18px]" />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  );
}
