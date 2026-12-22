import { formatMs } from '../engine/utils';

export interface StrategyCardItem {
  id: string;
  shortLabel: string;
  isDefault: boolean;
  score: number;
  parseMs: number;
  parseSavedPct: number;
}

interface StrategyBarProps {
  items: StrategyCardItem[];
  selectedId: string;
  onSelect: (id: string) => void;
}

export function StrategyBar({ items, selectedId, onSelect }: StrategyBarProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
          Structure
        </span>
        <span className="text-[11px] text-[#8A8A8A]">Default minimizes parse time</span>
      </div>

      <div className="flex flex-wrap gap-2">
        {items.map((item) => {
          const active = item.id === selectedId;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`transition-soft inline-flex items-center gap-2.5 rounded-full border px-4 py-2 text-xs ${
                active
                  ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                  : 'border-[#E5E5E5] bg-white text-[#525252] hover:border-[#0A0A0A] hover:text-[#0A0A0A]'
              }`}
            >
              <span className="font-medium">
                {item.shortLabel}
                {item.isDefault && (
                  <span className={`ml-1 font-normal ${active ? 'text-white/60' : 'text-[#8A8A8A]'}`}>
                    · Default
                  </span>
                )}
              </span>
              <span
                className={`font-mono text-[11px] ${
                  active ? 'text-white/80' : 'text-[#8A8A8A]'
                }`}
              >
                {formatMs(item.parseMs)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
