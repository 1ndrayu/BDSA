import type { ScoringWeights, TuningOptions } from '../engine/types';
import { DEFAULT_WEIGHTS } from '../engine/utils';

interface TuningDrawerProps {
  open: boolean;
  tuning: TuningOptions;
  onChange: (next: TuningOptions) => void;
}

const WEIGHT_LABELS: { key: keyof ScoringWeights; label: string }[] = [
  { key: 'parsingEfficiency', label: 'Parse' },
  { key: 'lookupLatency', label: 'Lookup' },
  { key: 'cohesionCoupling', label: 'Cohesion' },
  { key: 'memoryEntropy', label: 'Entropy' },
  { key: 'maintainability', label: 'Clarity' },
  { key: 'aiReadiness', label: 'Locality' },
];

export function TuningDrawer({ open, tuning, onChange }: TuningDrawerProps) {
  if (!open) return null;

  const setWeight = (key: keyof ScoringWeights, value: number) => {
    onChange({
      ...tuning,
      weights: { ...tuning.weights, [key]: value },
    });
  };

  const reset = () => {
    onChange({
      weights: { ...DEFAULT_WEIGHTS },
      targetBranchingFactor: 6,
      maxDepthLimit: 2,
      splitGodFiles: true,
      eliminateBarrels: true,
    });
  };

  return (
    <div className="animate-soft rounded-2xl border border-[#E5E5E5] bg-white p-6">
      <div className="mb-5 flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
          Weights & Constraints
        </span>
        <button
          onClick={reset}
          className="transition-soft text-xs text-[#8A8A8A] underline-offset-4 hover:text-[#0A0A0A] hover:underline"
        >
          Reset
        </button>
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:col-span-2 sm:grid-cols-3">
          {WEIGHT_LABELS.map((w) => {
            const pct = Math.round(tuning.weights[w.key] * 100);
            return (
              <div key={w.key} className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-[#525252]">{w.label}</span>
                  <span className="font-mono text-[#0A0A0A]">{pct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={pct}
                  onChange={(e) => setWeight(w.key, Number(e.target.value) / 100)}
                  className="mono-range w-full"
                />
              </div>
            );
          })}
        </div>

        <div className="space-y-4 border-t border-[#E5E5E5] pt-4 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-[#525252]">B-Tree factor (k)</span>
              <span className="font-mono text-[#0A0A0A]">{tuning.targetBranchingFactor}</span>
            </div>
            <input
              type="range"
              min={3}
              max={14}
              value={tuning.targetBranchingFactor}
              onChange={(e) => onChange({ ...tuning, targetBranchingFactor: Number(e.target.value) })}
              className="mono-range w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-[#525252]">Max depth</span>
              <span className="font-mono text-[#0A0A0A]">{tuning.maxDepthLimit}</span>
            </div>
            <input
              type="range"
              min={1}
              max={5}
              value={tuning.maxDepthLimit}
              onChange={(e) => onChange({ ...tuning, maxDepthLimit: Number(e.target.value) })}
              className="mono-range w-full"
            />
          </div>

          <div className="flex gap-5 pt-1 text-xs text-[#525252]">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={tuning.eliminateBarrels}
                onChange={(e) => onChange({ ...tuning, eliminateBarrels: e.target.checked })}
                className="accent-[#0A0A0A]"
              />
              Drop barrels
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={tuning.splitGodFiles}
                onChange={(e) => onChange({ ...tuning, splitGodFiles: e.target.checked })}
                className="accent-[#0A0A0A]"
              />
              Split monoliths
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
