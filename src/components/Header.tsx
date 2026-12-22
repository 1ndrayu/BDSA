import { Download } from 'lucide-react';
import type { AnalysisMode } from '../engine/types';

interface HeaderProps {
  mode: AnalysisMode;
  hasActiveAnalysis: boolean;
  onModeSwitch: (mode: AnalysisMode) => void;
  onReset: () => void;
  onExport?: () => void;
  exportLabel?: string;
}

export function Header({
  mode,
  hasActiveAnalysis,
  onModeSwitch,
  onReset,
  onExport,
  exportLabel = 'Export',
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E5E5E5] bg-[#FAFAFA]/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
        <button
          onClick={onReset}
          className="transition-soft text-sm font-semibold tracking-tight text-[#0A0A0A] hover:opacity-65"
        >
          BDSA
        </button>

        <nav className="flex items-center gap-6">
          {(['repo', 'file'] as const).map((item) => {
            const active = mode === item;
            return (
              <button
                key={item}
                onClick={() => onModeSwitch(item)}
                className={`transition-soft relative py-1 text-xs font-medium ${
                  active ? 'text-[#0A0A0A]' : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
                }`}
              >
                {item === 'repo' ? 'Project' : 'Single File'}
                <span
                  className={`transition-soft absolute inset-x-0 -bottom-[21px] h-[1.5px] bg-[#0A0A0A] ${
                    active ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-4">
          {hasActiveAnalysis ? (
            <>
              <button
                onClick={onReset}
                className="transition-soft text-xs font-medium text-[#525252] hover:text-[#0A0A0A]"
              >
                New
              </button>
              {onExport && (
                <button
                  onClick={onExport}
                  className="transition-soft inline-flex items-center gap-1.5 rounded-full bg-[#0A0A0A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#262626]"
                >
                  <Download className="h-3.5 w-3.5" />
                  {exportLabel}
                </button>
              )}
            </>
          ) : (
            <span className="text-xs text-[#8A8A8A]">Local</span>
          )}
        </div>
      </div>
    </header>
  );
}
