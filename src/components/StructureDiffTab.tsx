import { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronRight } from 'lucide-react';
import type {
  FileMoveAction,
  SingleFileAnalysis,
  SingleFileStrategyResult,
  VirtualFile,
} from '../engine/types';
import { formatBytes, formatMs } from '../engine/utils';

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
  file?: VirtualFile;
}

function buildTree(files: VirtualFile[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', isDir: true, children: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let cur = root;
    let accum = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accum = accum ? `${accum}/${part}` : part;
      const isLast = i === parts.length - 1;
      let existing = cur.children.find((c) => c.name === part && c.isDir === !isLast);
      if (!existing) {
        existing = { name: part, path: accum, isDir: !isLast, children: [], file: isLast ? f : undefined };
        cur.children.push(existing);
      }
      cur = existing;
    }
  }
  const sortTree = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    nodes.forEach((n) => sortTree(n.children));
  };
  sortTree(root.children);
  return root.children;
}

function MinimalTree({
  nodes,
  depth = 0,
  onInspect,
}: {
  nodes: TreeNode[];
  depth?: number;
  onInspect?: (file: VirtualFile) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (path: string) => {
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className="space-y-0.5">
      {nodes.map((node) => {
        const isOpen = !closed.has(node.path);
        return (
          <div key={node.path}>
            <div
              className="group flex items-center justify-between rounded-lg py-1 pr-2 text-xs transition-soft hover:bg-[#F3F3F3]"
              style={{ paddingLeft: `${depth * 14 + 6}px` }}
            >
              <button
                onClick={() => node.isDir && toggle(node.path)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {node.isDir ? (
                  <>
                    {isOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0 text-[#8A8A8A]" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0 text-[#8A8A8A]" />
                    )}
                    <span className="truncate font-mono font-medium text-[#0A0A0A]">
                      {node.name}/
                    </span>
                  </>
                ) : (
                  <>
                    <span className="w-3 shrink-0" />
                    <span className="truncate font-mono text-[#525252]">{node.name}</span>
                  </>
                )}
              </button>

              {!node.isDir && node.file && !node.file.isBinaryPlaceholder && onInspect && (
                <button
                  onClick={() => onInspect(node.file!)}
                  className="transition-soft opacity-0 group-hover:opacity-100 text-[10px] font-medium text-[#0A0A0A] underline underline-offset-2"
                >
                  Inspect
                </button>
              )}
            </div>
            {node.isDir && isOpen && (
              <MinimalTree nodes={node.children} depth={depth + 1} onInspect={onInspect} />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function RepoStructureDiffTab({
  originalFiles,
  restructuredFiles,
  moves,
  onOptimizeSingleFile,
}: {
  originalFiles: VirtualFile[];
  restructuredFiles: VirtualFile[];
  moves: FileMoveAction[];
  onOptimizeSingleFile: (file: VirtualFile) => void;
}) {
  const [query, setQuery] = useState('');
  const beforeTree = useMemo(() => buildTree(originalFiles), [originalFiles]);
  const afterTree = useMemo(() => buildTree(restructuredFiles), [restructuredFiles]);

  const changes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return moves.filter(
      (m) => m.action !== 'keep' && (!q || m.from.toLowerCase().includes(q) || m.to.toLowerCase().includes(q)),
    );
  }, [moves, query]);

  return (
    <div className="animate-soft space-y-10">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-5">
          <div className="mb-4 flex items-baseline justify-between border-b border-[#E5E5E5] pb-3">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
              Before
            </span>
            <span className="font-mono text-[11px] text-[#8A8A8A]">{originalFiles.length} files</span>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            <MinimalTree nodes={beforeTree} onInspect={onOptimizeSingleFile} />
          </div>
        </div>

        <div className="rounded-2xl border border-[#0A0A0A]/20 bg-white p-5">
          <div className="mb-4 flex items-baseline justify-between border-b border-[#E5E5E5] pb-3">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#0A0A0A]">
              After
            </span>
            <span className="font-mono text-[11px] text-[#525252]">
              {restructuredFiles.length} files
            </span>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            <MinimalTree nodes={afterTree} onInspect={onOptimizeSingleFile} />
          </div>
        </div>
      </div>

      {/* Minimal Move Table */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            Move Plan ({changes.length})
          </span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter path…"
            className="w-56 border-b border-[#D4D4D4] bg-transparent pb-1 font-mono text-xs text-[#0A0A0A] outline-none transition-soft placeholder:text-[#A3A3A3] focus:border-[#0A0A0A]"
          />
        </div>

        <div className="overflow-x-auto border-y border-[#E5E5E5]">
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-[#EBEBEB]">
              {changes.map((m, i) => (
                <tr key={i} className="transition-soft hover:bg-[#F5F5F5]">
                  <td className="w-28 py-2.5 pr-4 font-mono text-[10px] uppercase text-[#8A8A8A]">
                    {m.action}
                  </td>
                  <td className="max-w-[260px] truncate py-2.5 font-mono text-[11px] text-[#737373]">
                    {m.from}
                  </td>
                  <td className="w-8 px-2 py-2.5 text-[#A3A3A3]">
                    <ArrowRight className="h-3 w-3" />
                  </td>
                  <td className="max-w-[260px] truncate py-2.5 font-mono text-[11px] text-[#0A0A0A]">
                    {m.to}
                  </td>
                  <td className="py-2.5 pl-4 text-right font-mono text-[11px] text-[#8A8A8A]">
                    {m.rewrittenImports > 0 ? `${m.rewrittenImports} ref` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SingleFileDiffTab({
  analysis,
  strategy,
}: {
  analysis: SingleFileAnalysis;
  strategy: SingleFileStrategyResult;
}) {
  const b = strategy.benchmark;
  const maxLines = 100;
  const orig = analysis.content.split('\n').slice(0, maxLines).join('\n');
  const next = strategy.transformedContent.split('\n').slice(0, maxLines).join('\n');

  return (
    <div className="animate-soft space-y-10">
      <div className="grid grid-cols-2 gap-8 border-b border-[#E5E5E5] pb-8 sm:grid-cols-4">
        {[
          { label: 'Parse', val: formatMs(b.parseMsAfter), sub: `was ${formatMs(b.parseMsBefore)}` },
          { label: 'Lookup', val: formatMs(b.lookupMsAfter), sub: `was ${formatMs(b.lookupMsBefore)}` },
          { label: 'Size', val: formatBytes(b.bytesAfter), sub: `${b.bytesDeltaPct <= 0 ? '' : '+'}${b.bytesDeltaPct}%` },
          { label: 'Depth', val: `${b.depthAfter}`, sub: `was ${b.depthBefore}` },
        ].map((item) => (
          <div key={item.label}>
            <div className="text-[11px] text-[#8A8A8A]">{item.label}</div>
            <div className="mt-1 font-mono text-xl font-medium text-[#0A0A0A]">{item.val}</div>
            <div className="mt-0.5 font-mono text-[11px] text-[#8A8A8A]">{item.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-5">
          <div className="mb-3 flex items-baseline justify-between border-b border-[#E5E5E5] pb-2.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
              Before
            </span>
            <span className="font-mono text-[11px] text-[#8A8A8A]">{formatBytes(b.bytesBefore)}</span>
          </div>
          <pre className="max-h-[420px] overflow-auto font-mono text-[11px] leading-relaxed text-[#525252]">
            {orig}
          </pre>
        </div>

        <div className="rounded-2xl border border-[#0A0A0A]/20 bg-white p-5">
          <div className="mb-3 flex items-baseline justify-between border-b border-[#E5E5E5] pb-2.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#0A0A0A]">
              After · {strategy.shortLabel}
            </span>
            <span className="font-mono text-[11px] text-[#525252]">{formatBytes(b.bytesAfter)}</span>
          </div>
          <pre className="max-h-[420px] overflow-auto font-mono text-[11px] leading-relaxed text-[#0A0A0A]">
            {next}
          </pre>
        </div>
      </div>
    </div>
  );
}
