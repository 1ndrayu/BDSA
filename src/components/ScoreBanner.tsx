import type { ScoreBreakdown } from '../engine/types';
import { formatMs } from '../engine/utils';

interface ScoreBannerProps {
  title: string;
  meta: string;
  beforeScore: ScoreBreakdown;
  afterScore: ScoreBreakdown;
  beforeParseMs: number;
  afterParseMs: number;
  strategyName: string;
  isDefaultStrategy: boolean;
  extraStatLabel: string;
  extraStatValue: string;
}

const AXES: { key: keyof Omit<ScoreBreakdown, 'overall' | 'grade'>; label: string }[] = [
  { key: 'parsingEfficiency', label: 'Parse' },
  { key: 'lookupLatency', label: 'Lookup' },
  { key: 'cohesionCoupling', label: 'Cohesion' },
  { key: 'memoryEntropy', label: 'Entropy' },
  { key: 'maintainability', label: 'Clarity' },
  { key: 'aiReadiness', label: 'Locality' },
];

export function ScoreBanner({
  title,
  meta,
  beforeScore,
  afterScore,
  beforeParseMs,
  afterParseMs,
  strategyName,
  isDefaultStrategy,
  extraStatLabel,
  extraStatValue,
}: ScoreBannerProps) {
  const scoreDelta = afterScore.overall - beforeScore.overall;
  const parsePct = beforeParseMs > 0 ? ((beforeParseMs - afterParseMs) / beforeParseMs) * 100 : 0;

  return (
    <section className="animate-soft space-y-8 border-b border-[#E5E5E5] pb-10">
      <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            <span>{isDefaultStrategy ? 'Default · Parse-Optimal' : 'Alternative'}</span>
            <span>—</span>
            <span>{strategyName}</span>
          </div>
          <h1 className="text-2xl font-medium tracking-tight text-[#0A0A0A] sm:text-3xl">
            {title}
          </h1>
          <p className="font-mono text-xs text-[#8A8A8A]">{meta}</p>
        </div>

        {/* Calm Primary Metrics */}
        <div className="flex flex-wrap items-end gap-10">
          <div>
            <div className="text-[11px] text-[#8A8A8A]">Score</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-medium tracking-tight text-[#0A0A0A]">
                {afterScore.overall}
              </span>
              <span className="font-mono text-xs text-[#8A8A8A]">
                from {beforeScore.overall}
              </span>
              <span className="font-mono text-xs font-medium text-[#0A0A0A]">
                {scoreDelta >= 0 ? `+${scoreDelta}` : scoreDelta}
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[#8A8A8A]">Parse Time</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-medium tracking-tight text-[#0A0A0A]">
                {formatMs(afterParseMs)}
              </span>
              <span className="font-mono text-xs text-[#525252]">
                {parsePct >= 0 ? `−${parsePct.toFixed(0)}%` : `+${Math.abs(parsePct).toFixed(0)}%`}
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[#8A8A8A]">{extraStatLabel}</div>
            <div className="mt-1 font-mono text-xl font-medium text-[#0A0A0A]">
              {extraStatValue}
            </div>
          </div>
        </div>
      </div>

      {/* Minimal Monochrome 6-Axis Bars */}
      <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
        {AXES.map((axis) => {
          const b = beforeScore[axis.key];
          const a = afterScore[axis.key];
          return (
            <div key={axis.key} className="space-y-1.5">
              <div className="flex items-baseline justify-between text-[11px]">
                <span className="text-[#525252]">{axis.label}</span>
                <span className="font-mono text-[#0A0A0A]">{a}</span>
              </div>
              <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-[#E5E5E5]">
                <div
                  className="transition-soft absolute inset-y-0 left-0 bg-[#C2C2C2]"
                  style={{ width: `${b}%` }}
                />
                <div
                  className="transition-soft absolute inset-y-0 left-0 bg-[#0A0A0A]"
                  style={{ width: `${a}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
