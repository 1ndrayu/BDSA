import { useState } from 'react';
import { Check, Copy, Download, FolderPlus } from 'lucide-react';
import {
  createRepoCopy,
  createSingleFileCopy,
  downloadRepoZip,
  downloadSingleFileBundle,
  generateApplyScript,
  generateRepoAiPrompt,
  generateRepoArchitecture,
  generateRepoMigrationReport,
  generateSingleFileArchitecture,
  supportsDirectoryPicker,
} from '../engine/exporter';
import type { CopyResult } from '../engine/exporter';
import type {
  RepoAnalysis,
  RepoStrategyResult,
  SingleFileAnalysis,
  SingleFileStrategyResult,
} from '../engine/types';
import { formatMs } from '../engine/utils';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      className="transition-soft inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#0A0A0A]"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function StatusNote({ result, error }: { result: CopyResult | null; error: string | null }) {
  if (error) {
    return (
      <p className="animate-soft text-xs text-[#0A0A0A] underline decoration-[#A3A3A3] underline-offset-4">
        {error}
      </p>
    );
  }
  if (!result || result.status === 'cancelled') return null;
  return (
    <p className="animate-soft font-mono text-[11px] text-[#525252]">
      {result.status === 'written'
        ? `Created copy at ${result.targetName} (${result.fileCount} ${result.fileCount === 1 ? 'file' : 'files'}) — original untouched.`
        : `Downloaded ${result.targetName} (${result.fileCount} ${result.fileCount === 1 ? 'file' : 'files'}).`}
    </p>
  );
}

export function RepoExportTab({
  analysis,
  strategy,
  allStrategies,
  onSelectStrategy,
}: {
  analysis: RepoAnalysis;
  strategy: RepoStrategyResult;
  allStrategies: RepoStrategyResult[];
  onSelectStrategy: (id: string) => void;
}) {
  const [doc, setDoc] = useState<'architecture' | 'script' | 'report' | 'prompt'>('architecture');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<CopyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canPickDir = supportsDirectoryPicker();
  const content =
    doc === 'architecture'
      ? generateRepoArchitecture(analysis, strategy)
      : doc === 'script'
        ? generateApplyScript(analysis, strategy)
        : doc === 'report'
          ? generateRepoMigrationReport(analysis, strategy)
          : generateRepoAiPrompt(analysis, strategy);

  const handleCreateCopy = async (target: RepoStrategyResult) => {
    setError(null);
    setBusyId(target.id);
    try {
      const res = await createRepoCopy(analysis, target);
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create copy.');
    } finally {
      setBusyId(null);
    }
  };

  const ranked = [...allStrategies].sort((a, b) => b.scores.overall - a.scores.overall);

  return (
    <div className="animate-soft space-y-10">
      {/* Primary Active Output */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-5">
            {([
              { id: 'architecture', label: 'Architecture' },
              { id: 'script', label: 'Copy Script' },
              { id: 'report', label: 'Report' },
              { id: 'prompt', label: 'AI Prompt' },
            ] as const).map((item) => (
              <button
                key={item.id}
                onClick={() => setDoc(item.id)}
                className={`transition-soft text-xs font-medium ${
                  doc === item.id
                    ? 'text-[#0A0A0A] underline underline-offset-8'
                    : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <CopyButton text={content} />
            <button
              onClick={() => void downloadRepoZip(analysis, strategy)}
              className="transition-soft inline-flex items-center gap-1.5 rounded-full border border-[#D4D4D4] bg-white px-3.5 py-2 text-xs font-medium text-[#0A0A0A] hover:border-[#0A0A0A]"
            >
              <Download className="h-3.5 w-3.5" />
              .zip
            </button>
            <button
              disabled={busyId !== null}
              onClick={() => void handleCreateCopy(strategy)}
              className="transition-soft inline-flex items-center gap-1.5 rounded-full bg-[#0A0A0A] px-4 py-2 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-40"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              {busyId === strategy.id
                ? 'Creating…'
                : canPickDir
                  ? 'Create folder copy'
                  : 'Download copy'}
            </button>
          </div>
        </div>

        <StatusNote result={result} error={error} />

        <pre className="max-h-[420px] overflow-auto rounded-2xl border border-[#E5E5E5] bg-white p-6 font-mono text-[11px] leading-relaxed text-[#0A0A0A]">
          {content}
        </pre>
      </div>

      {/* Create Copy for ANY Provided Score */}
      <div className="space-y-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            Create copy for any score
          </span>
          <span className="text-[11px] text-[#8A8A8A]">
            {canPickDir ? 'Original folder stays untouched' : 'Exports as .zip copy'}
          </span>
        </div>

        <div className="divide-y divide-[#E5E5E5] border-y border-[#E5E5E5]">
          {ranked.map((item) => {
            const active = item.id === strategy.id;
            return (
              <div
                key={item.id}
                className="transition-soft flex flex-wrap items-center justify-between gap-4 py-3.5 hover:bg-[#F5F5F5]/70 hover:px-2"
              >
                <button
                  onClick={() => {
                    onSelectStrategy(item.id);
                    setDoc('architecture');
                  }}
                  className="flex min-w-0 items-baseline gap-3 text-left"
                >
                  <span className="font-mono text-sm font-medium text-[#0A0A0A]">
                    {item.scores.overall}
                  </span>
                  <span className="text-sm font-medium text-[#0A0A0A]">
                    {item.shortLabel}
                    {item.isDefault && (
                      <span className="ml-1.5 text-xs font-normal text-[#8A8A8A]">Default</span>
                    )}
                  </span>
                  <span className="font-mono text-[11px] text-[#8A8A8A]">
                    {formatMs(item.restructuredMetrics.estimatedParseMs)} · depth {item.restructuredMetrics.maxDepth}
                  </span>
                </button>

                <div className="flex items-center gap-4">
                  <button
                    onClick={() => {
                      onSelectStrategy(item.id);
                      setDoc('architecture');
                    }}
                    className={`transition-soft text-xs ${
                      active ? 'font-medium text-[#0A0A0A]' : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
                    }`}
                  >
                    {active ? 'Viewing' : 'Architecture'}
                  </button>
                  <button
                    disabled={busyId !== null}
                    onClick={() => void handleCreateCopy(item)}
                    className="transition-soft rounded-full border border-[#D4D4D4] bg-white px-3 py-1 text-xs font-medium text-[#0A0A0A] hover:border-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white disabled:opacity-40"
                  >
                    {busyId === item.id ? 'Creating…' : 'Create copy'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function SingleFileExportTab({
  analysis,
  strategy,
  allStrategies,
  onSelectStrategy,
}: {
  analysis: SingleFileAnalysis;
  strategy: SingleFileStrategyResult;
  allStrategies: SingleFileStrategyResult[];
  onSelectStrategy: (id: string) => void;
}) {
  const [doc, setDoc] = useState<'architecture' | 'output' | 'schema'>('architecture');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<CopyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const content =
    doc === 'architecture'
      ? generateSingleFileArchitecture(analysis, strategy)
      : doc === 'output'
        ? strategy.transformedContent
        : strategy.schemaPreview;

  const handleCreateCopy = async (target: SingleFileStrategyResult) => {
    setError(null);
    setBusyId(target.id);
    try {
      const res = await createSingleFileCopy(analysis, target);
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create copy.');
    } finally {
      setBusyId(null);
    }
  };

  const ranked = [...allStrategies].sort((a, b) => b.scores.overall - a.scores.overall);
  const isFolder = strategy.artifacts.length > 1;

  return (
    <div className="animate-soft space-y-10">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-5">
            {([
              { id: 'architecture', label: 'Architecture' },
              { id: 'output', label: 'Output' },
              { id: 'schema', label: 'Schema' },
            ] as const).map((item) => (
              <button
                key={item.id}
                onClick={() => setDoc(item.id)}
                className={`transition-soft text-xs font-medium ${
                  doc === item.id
                    ? 'text-[#0A0A0A] underline underline-offset-8'
                    : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <CopyButton text={content} />
            <button
              onClick={() => void downloadSingleFileBundle(analysis, strategy)}
              className="transition-soft inline-flex items-center gap-1.5 rounded-full border border-[#D4D4D4] bg-white px-3.5 py-2 text-xs font-medium text-[#0A0A0A] hover:border-[#0A0A0A]"
            >
              <Download className="h-3.5 w-3.5" />
              {isFolder ? '.zip' : 'file'}
            </button>
            <button
              disabled={busyId !== null}
              onClick={() => void handleCreateCopy(strategy)}
              className="transition-soft inline-flex items-center gap-1.5 rounded-full bg-[#0A0A0A] px-4 py-2 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-40"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              {busyId === strategy.id
                ? 'Saving…'
                : isFolder
                  ? 'Create folder copy'
                  : 'Save file copy'}
            </button>
          </div>
        </div>

        <StatusNote result={result} error={error} />

        <pre className="max-h-[420px] overflow-auto rounded-2xl border border-[#E5E5E5] bg-white p-6 font-mono text-[11px] leading-relaxed text-[#0A0A0A]">
          {content}
        </pre>
      </div>

      {/* Create Copy for ANY Provided Score */}
      <div className="space-y-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
            Create copy for any score
          </span>
          <span className="text-[11px] text-[#8A8A8A]">Original file stays untouched</span>
        </div>

        <div className="divide-y divide-[#E5E5E5] border-y border-[#E5E5E5]">
          {ranked.map((item) => {
            const active = item.id === strategy.id;
            return (
              <div
                key={item.id}
                className="transition-soft flex flex-wrap items-center justify-between gap-4 py-3.5 hover:bg-[#F5F5F5]/70 hover:px-2"
              >
                <button
                  onClick={() => {
                    onSelectStrategy(item.id);
                    setDoc('architecture');
                  }}
                  className="flex min-w-0 items-baseline gap-3 text-left"
                >
                  <span className="font-mono text-sm font-medium text-[#0A0A0A]">
                    {item.scores.overall}
                  </span>
                  <span className="text-sm font-medium text-[#0A0A0A]">
                    {item.shortLabel}
                    {item.isDefault && (
                      <span className="ml-1.5 text-xs font-normal text-[#8A8A8A]">Default</span>
                    )}
                  </span>
                  <span className="font-mono text-[11px] text-[#8A8A8A]">
                    {formatMs(item.benchmark.parseMsAfter)} · {item.artifacts.length > 1 ? `${item.artifacts.length} files` : '1 file'}
                  </span>
                </button>

                <div className="flex items-center gap-4">
                  <button
                    onClick={() => {
                      onSelectStrategy(item.id);
                      setDoc('architecture');
                    }}
                    className={`transition-soft text-xs ${
                      active ? 'font-medium text-[#0A0A0A]' : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
                    }`}
                  >
                    {active ? 'Viewing' : 'Architecture'}
                  </button>
                  <button
                    disabled={busyId !== null}
                    onClick={() => void handleCreateCopy(item)}
                    className="transition-soft rounded-full border border-[#D4D4D4] bg-white px-3 py-1 text-xs font-medium text-[#0A0A0A] hover:border-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white disabled:opacity-40"
                  >
                    {busyId === item.id ? 'Saving…' : 'Create copy'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
