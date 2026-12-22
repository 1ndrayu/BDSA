import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  Bottleneck,
  FileNodeMetrics,
  ImportEdge,
  VirtualFile,
} from '../engine/types';
import { basename, formatMs } from '../engine/utils';

interface ComparisonRow {
  name: string;
  score: number;
  parseMs: number;
  isActive: boolean;
  isDefault: boolean;
}

interface OverviewTabProps {
  tagline: string;
  algorithmName: string;
  complexityClass: string;
  bottlenecks: Bottleneck[];
  steps: { title: string; detail: string; impact: string }[];
  comparisonRows: ComparisonRow[];
  currentParseMs: number;
  graph?: {
    files: VirtualFile[];
    edges: ImportEdge[];
    nodeMetrics: Record<string, FileNodeMetrics>;
  };
}

export function OverviewTab({
  tagline,
  algorithmName,
  complexityClass,
  bottlenecks,
  steps,
  comparisonRows,
  currentParseMs,
  graph,
}: OverviewTabProps) {
  const [showGraph, setShowGraph] = useState(false);

  const chartData = [
    { name: 'Current', parseMs: currentParseMs, isActive: false, isBaseline: true },
    ...comparisonRows.map((r) => ({ ...r, isBaseline: false })),
  ];

  // Minimal monochrome layered DAG geometry
  const dag = useMemo(() => {
    if (!graph || !showGraph) return null;
    const visible = graph.files.filter((f) => graph.nodeMetrics[f.path] && !f.isBinaryPlaceholder).slice(0, 40);
    const tiers = new Map<number, VirtualFile[]>();
    let maxTier = 0;
    for (const f of visible) {
      const t = graph.nodeMetrics[f.path].tier;
      maxTier = Math.max(maxTier, t);
      if (!tiers.has(t)) tiers.set(t, []);
      tiers.get(t)!.push(f);
    }
    let maxRows = 1;
    for (const arr of tiers.values()) maxRows = Math.max(maxRows, arr.length);

    const colW = 190;
    const rowH = 44;
    const padX = 90;
    const padY = 40;
    const width = Math.max(760, (maxTier + 1) * colW + padX);
    const height = Math.max(300, maxRows * rowH + padY * 2);
    const pos = new Map<string, { x: number; y: number }>();

    for (const [tier, arr] of tiers.entries()) {
      const totalH = (arr.length - 1) * rowH;
      const startY = height / 2 - totalH / 2;
      arr.forEach((f, i) => pos.set(f.path, { x: padX + tier * colW, y: startY + i * rowH }));
    }
    return { visible, pos, width, height };
  }, [graph, showGraph]);

  return (
    <div className="animate-soft space-y-12">
      {/* Concise Strategy Line */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-baseline sm:justify-between">
        <p className="max-w-2xl text-sm leading-relaxed text-[#525252]">{tagline}</p>
        <p className="shrink-0 font-mono text-[11px] text-[#8A8A8A]">
          {algorithmName} · {complexityClass}
        </p>
      </div>

      {/* Monochrome Parse-Time Comparison Chart */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
        <div className="mb-6 flex items-baseline justify-between">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            Parse Time Comparison (ms)
          </span>
          <span className="font-mono text-[11px] text-[#8A8A8A]">
            Baseline {formatMs(currentParseMs)}
          </span>
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 4, right: 8, left: -12, bottom: 16 }}>
              <CartesianGrid strokeDasharray="2 4" stroke="#EBEBEB" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#737373', fontSize: 11 }}
                axisLine={{ stroke: '#E5E5E5' }}
                tickLine={false}
                interval={0}
                angle={-12}
                textAnchor="end"
                height={42}
              />
              <YAxis
                tick={{ fill: '#8A8A8A', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)}`}
              />
              <Tooltip
                cursor={{ fill: '#F5F5F5' }}
                contentStyle={{
                  backgroundColor: '#0A0A0A',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: '#FFFFFF',
                  padding: '6px 10px',
                }}
                itemStyle={{ color: '#FFFFFF' }}
                labelStyle={{ color: '#A3A3A3', fontSize: '11px' }}
                formatter={(value: unknown) => [formatMs(Number(value)), 'Parse']}
              />
              <Bar dataKey="parseMs" radius={[4, 4, 0, 0]} maxBarSize={38}>
                {chartData.map((entry, idx) => (
                  <Cell
                    key={idx}
                    fill={entry.isActive ? '#0A0A0A' : entry.isBaseline ? '#D4D4D4' : '#B5B5B5'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Two Balanced Minimal Lists */}
      <div className="grid gap-12 lg:grid-cols-2">
        {/* Actions */}
        <div>
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            Changes
          </span>
          <div className="mt-4 divide-y divide-[#E5E5E5] border-y border-[#E5E5E5]">
            {steps.map((s, i) => (
              <div key={i} className="flex items-baseline justify-between gap-6 py-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#0A0A0A]">{s.title}</p>
                  <p className="text-xs leading-relaxed text-[#737373]">{s.detail}</p>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[#525252]">{s.impact}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Issues Found */}
        <div>
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            Findings ({bottlenecks.length})
          </span>
          {bottlenecks.length === 0 ? (
            <p className="mt-4 border-y border-[#E5E5E5] py-5 text-sm text-[#737373]">
              No structural bottlenecks detected.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-[#E5E5E5] border-y border-[#E5E5E5]">
              {bottlenecks.map((b) => (
                <div key={b.id} className="flex items-baseline justify-between gap-6 py-4">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-[#0A0A0A]">{b.title}</p>
                    <p className="text-xs leading-relaxed text-[#737373]">{b.recommendation}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] uppercase text-[#8A8A8A]">
                    {b.severity}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Optional Quiet Monochrome Dependency Graph */}
      {graph && (
        <div className="border-t border-[#E5E5E5] pt-6">
          <button
            onClick={() => setShowGraph((v) => !v)}
            className="transition-soft text-xs font-medium text-[#525252] hover:text-[#0A0A0A]"
          >
            {showGraph ? 'Hide dependency graph −' : 'View dependency graph +'}
          </button>

          {showGraph && dag && (
            <div className="animate-soft mt-4 overflow-auto rounded-2xl border border-[#E5E5E5] bg-white p-4">
              <svg width={dag.width} height={dag.height} className="block min-w-full">
                {graph.edges.map((e, i) => {
                  const p1 = dag.pos.get(e.from);
                  const p2 = dag.pos.get(e.to);
                  if (!p1 || !p2) return null;
                  const cycle = Boolean(graph.nodeMetrics[e.from]?.inCycle && graph.nodeMetrics[e.to]?.inCycle);
                  const mx = (p1.x + p2.x) / 2;
                  return (
                    <path
                      key={i}
                      d={`M ${p1.x} ${p1.y} C ${mx} ${p1.y}, ${mx} ${p2.y}, ${p2.x} ${p2.y}`}
                      fill="none"
                      stroke={cycle ? '#0A0A0A' : '#D4D4D4'}
                      strokeWidth={cycle ? 1.6 : 1}
                      strokeDasharray={cycle ? '4 3' : undefined}
                    />
                  );
                })}
                {dag.visible.map((f) => {
                  const p = dag.pos.get(f.path);
                  const m = graph.nodeMetrics[f.path];
                  if (!p || !m) return null;
                  return (
                    <g key={f.path} transform={`translate(${p.x}, ${p.y})`}>
                      <rect
                        x={-64}
                        y={-13}
                        width={128}
                        height={26}
                        rx={13}
                        fill={m.inCycle ? '#0A0A0A' : '#FFFFFF'}
                        stroke="#0A0A0A"
                        strokeWidth={m.inCycle ? 1.2 : 0.8}
                      />
                      <text
                        textAnchor="middle"
                        y={3.5}
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                        fill={m.inCycle ? '#FFFFFF' : '#0A0A0A'}
                      >
                        {basename(f.path).slice(0, 14)}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <p className="mt-2 font-mono text-[10px] text-[#8A8A8A]">
                Inverted nodes indicate circular dependencies.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
