import { useRef, useState } from 'react';
import { ArrowUpRight, Loader2, Upload } from 'lucide-react';
import { SAMPLE_FILES, SAMPLE_REPOS } from '../engine/samples';
import type { SampleFilePreset, SampleRepoPreset } from '../engine/samples';
import type { AnalysisMode } from '../engine/types';

interface IntakeViewProps {
  mode: AnalysisMode;
  onModeChange: (mode: AnalysisMode) => void;
  onFilesSelected: (files: FileList | File[], forceMode?: AnalysisMode) => void;
  onGithubLoad: (url: string) => Promise<void>;
  onPasteSubmit: (fileName: string, content: string) => void;
  onLoadSampleRepo: (preset: SampleRepoPreset) => void;
  onLoadSampleFile: (preset: SampleFilePreset) => void;
  isLoading: boolean;
  error: string | null;
}

export function IntakeView({
  mode,
  onFilesSelected,
  onGithubLoad,
  onPasteSubmit,
  onLoadSampleRepo,
  onLoadSampleFile,
  isLoading,
  error,
}: IntakeViewProps) {
  const [source, setSource] = useState<'upload' | 'paste' | 'github'>('upload');
  const [isDragging, setIsDragging] = useState(false);
  const [githubUrl, setGithubUrl] = useState('');
  const [pasteName, setPasteName] = useState('data.json');
  const [pasteContent, setPasteContent] = useState('');

  const folderRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  return (
    <div className="animate-soft mx-auto max-w-3xl px-6 py-20 sm:py-28">
      <div className="space-y-4">
        <h1 className="text-3xl font-medium tracking-tight text-[#0A0A0A] sm:text-[42px] sm:leading-[1.12]">
          Restructure repositories and files for faster parsing.
        </h1>
        <p className="max-w-xl text-sm leading-relaxed text-[#525252] sm:text-[15px]">
          Drop a folder, archive, or single file. BDSA scores its layout, applies the lowest parse-time structure by default, and lets you compare alternatives.
        </p>
      </div>

      {/* Minimal Source Switcher */}
      <div className="mt-12 flex items-center gap-6 border-b border-[#E5E5E5]">
        {([
          { id: 'upload', label: 'Upload' },
          { id: 'paste', label: 'Paste' },
          { id: 'github', label: 'GitHub' },
        ] as const).map((t) => (
          <button
            key={t.id}
            onClick={() => setSource(t.id)}
            className={`transition-soft relative pb-3 text-xs font-medium ${
              source === t.id ? 'text-[#0A0A0A]' : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
            }`}
          >
            {t.label}
            <span
              className={`transition-soft absolute inset-x-0 bottom-[-1px] h-[1.5px] bg-[#0A0A0A] ${
                source === t.id ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>
        ))}
      </div>

      {/* Active Input */}
      <div className="mt-6">
        {source === 'upload' && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`transition-soft flex flex-col items-center justify-center rounded-2xl border border-dashed px-8 py-14 text-center ${
              isDragging
                ? 'border-[#0A0A0A] bg-[#F3F3F3]'
                : 'border-[#D4D4D4] bg-white hover:border-[#A3A3A3]'
            }`}
          >
            {isLoading ? (
              <div className="flex items-center gap-2.5 text-xs font-medium text-[#525252]">
                <Loader2 className="h-4 w-4 animate-spin text-[#0A0A0A]" />
                Analyzing structure…
              </div>
            ) : (
              <>
                <Upload className="h-5 w-5 text-[#525252]" strokeWidth={1.6} />
                <p className="mt-3 text-sm font-medium text-[#0A0A0A]">
                  Drop a folder, .zip, or single file
                </p>
                <p className="mt-1 text-xs text-[#8A8A8A]">
                  Processed locally in your browser
                </p>
                <div className="mt-6 flex items-center gap-3">
                  <button
                    onClick={() => folderRef.current?.click()}
                    className="transition-soft rounded-full bg-[#0A0A0A] px-4 py-2 text-xs font-medium text-white hover:bg-[#262626]"
                  >
                    Select folder
                  </button>
                  <button
                    onClick={() => fileRef.current?.click()}
                    className="transition-soft rounded-full border border-[#D4D4D4] bg-white px-4 py-2 text-xs font-medium text-[#0A0A0A] hover:border-[#0A0A0A]"
                  >
                    {mode === 'file' ? 'Select file' : 'Select .zip / file'}
                  </button>
                </div>
                <input
                  ref={folderRef}
                  type="file"
                  className="hidden"
                  multiple
                  webkitdirectory=""
                  onChange={(e) => e.target.files && onFilesSelected(e.target.files, 'repo')}
                />
                <input
                  ref={fileRef}
                  type="file"
                  className="hidden"
                  multiple
                  onChange={(e) => e.target.files && onFilesSelected(e.target.files)}
                />
              </>
            )}
          </div>
        )}

        {source === 'paste' && (
          <div className="animate-soft space-y-3 rounded-2xl border border-[#E5E5E5] bg-white p-5">
            <input
              value={pasteName}
              onChange={(e) => setPasteName(e.target.value)}
              placeholder="data.json"
              className="w-48 border-b border-[#E5E5E5] bg-transparent pb-1.5 font-mono text-xs text-[#0A0A0A] outline-none focus:border-[#0A0A0A]"
            />
            <textarea
              value={pasteContent}
              onChange={(e) => setPasteContent(e.target.value)}
              rows={8}
              placeholder="Paste JSON, CSV, or source code…"
              className="w-full resize-none rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] p-3.5 font-mono text-xs text-[#0A0A0A] outline-none transition-soft focus:border-[#0A0A0A]"
            />
            <div className="flex justify-end">
              <button
                disabled={!pasteContent.trim() || isLoading}
                onClick={() => onPasteSubmit(pasteName.trim() || 'snippet.txt', pasteContent)}
                className="transition-soft rounded-full bg-[#0A0A0A] px-5 py-2 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-30"
              >
                Analyze
              </button>
            </div>
          </div>
        )}

        {source === 'github' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (githubUrl.trim()) void onGithubLoad(githubUrl.trim());
            }}
            className="animate-soft flex gap-3 rounded-2xl border border-[#E5E5E5] bg-white p-4"
          >
            <input
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              placeholder="owner/repo or https://github.com/owner/repo"
              className="flex-1 bg-transparent px-2 font-mono text-xs text-[#0A0A0A] outline-none placeholder:text-[#A3A3A3]"
            />
            <button
              type="submit"
              disabled={!githubUrl.trim() || isLoading}
              className="transition-soft rounded-full bg-[#0A0A0A] px-5 py-2 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-30"
            >
              {isLoading ? 'Loading…' : 'Scan'}
            </button>
          </form>
        )}

        {error && (
          <p className="mt-3 text-xs font-medium text-[#0A0A0A] underline decoration-[#A3A3A3] underline-offset-4">
            {error}
          </p>
        )}
      </div>

      {/* Calm Minimal Sample List */}
      <div className="mt-16">
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8A8A]">
          Examples
        </p>
        <div className="mt-3 divide-y divide-[#E5E5E5] border-y border-[#E5E5E5]">
          {SAMPLE_REPOS.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onLoadSampleRepo(preset)}
              className="transition-soft group flex w-full items-center justify-between py-3.5 text-left hover:px-2"
            >
              <div className="flex items-baseline gap-3">
                <span className="text-sm font-medium text-[#0A0A0A]">{preset.name}</span>
                <span className="font-mono text-[11px] text-[#8A8A8A]">Project</span>
              </div>
              <ArrowUpRight className="transition-soft h-4 w-4 text-[#A3A3A3] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#0A0A0A]" />
            </button>
          ))}
          {SAMPLE_FILES.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onLoadSampleFile(preset)}
              className="transition-soft group flex w-full items-center justify-between py-3.5 text-left hover:px-2"
            >
              <div className="flex items-baseline gap-3">
                <span className="font-mono text-[13px] font-medium text-[#0A0A0A]">
                  {preset.fileName}
                </span>
                <span className="font-mono text-[11px] text-[#8A8A8A]">File</span>
              </div>
              <ArrowUpRight className="transition-soft h-4 w-4 text-[#A3A3A3] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#0A0A0A]" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
