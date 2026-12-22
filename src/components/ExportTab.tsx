import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  downloadRepoZip,
  downloadSingleFileBundle,
  generateApplyScript,
  generateRepoAiPrompt,
  generateRepoMigrationReport,
} from '../engine/exporter';
import type {
  RepoAnalysis,
  RepoStrategyResult,
  SingleFileAnalysis,
  SingleFileStrategyResult,
} from '../engine/types';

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

export function RepoExportTab({
  analysis,
  strategy,
}: {
  analysis: RepoAnalysis;
  strategy: RepoStrategyResult;
}) {
  const [doc, setDoc] = useState<'script' | 'report' | 'prompt'>('script');
  const content =
    doc === 'script'
      ? generateApplyScript(analysis, strategy)
      : doc === 'report'
        ? generateRepoMigrationReport(analysis, strategy)
        : generateRepoAiPrompt(analysis, strategy);

  return (
    <div className="animate-soft space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-5">
          {([
            { id: 'script', label: 'Script' },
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

        <div className="flex items-center gap-5">
          <CopyButton text={content} />
          <button
            onClick={() => void downloadRepoZip(analysis, strategy)}
            className="transition-soft inline-flex items-center gap-1.5 rounded-full bg-[#0A0A0A] px-4 py-2 text-xs font-medium text-white hover:bg-[#262626]"
          >
            <Download className="h-3.5 w-3.5" />
            Download .zip
          </button>
        </div>
      </div>

      <pre className="max-h-[460px] overflow-auto rounded-2xl border border-[#E5E5E5] bg-white p-6 font-mono text-[11px] leading-relaxed text-[#0A0A0A]">
        {content}
      </pre>
    </div>
  );
}

export function SingleFileExportTab({
  analysis,
  strategy,
}: {
  analysis: SingleFileAnalysis;
  strategy: SingleFileStrategyResult;
}) {
  const [doc, setDoc] = useState<'output' | 'schema'>('output');
  const content = doc === 'output' ? strategy.transformedContent : strategy.schemaPreview;

  return (
    <div className="animate-soft space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-5">
          {([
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

        <div className="flex items-center gap-5">
          <CopyButton text={content} />
          <button
            onClick={() => void downloadSingleFileBundle(analysis, strategy)}
            className="transition-soft inline-flex items-center gap-1.5 rounded-full bg-[#0A0A0A] px-4 py-2 text-xs font-medium text-white hover:bg-[#262626]"
          >
            <Download className="h-3.5 w-3.5" />
            Download {strategy.artifacts.length > 1 ? '.zip' : 'file'}
          </button>
        </div>
      </div>

      <pre className="max-h-[460px] overflow-auto rounded-2xl border border-[#E5E5E5] bg-white p-6 font-mono text-[11px] leading-relaxed text-[#0A0A0A]">
        {content}
      </pre>
    </div>
  );
}
