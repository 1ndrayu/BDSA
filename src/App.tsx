import { useMemo, useState } from 'react';
import { ArrowLeft, SlidersHorizontal } from 'lucide-react';
import { RepoExportTab, SingleFileExportTab } from './components/ExportTab';
import { Header } from './components/Header';
import { IntakeView } from './components/IntakeView';
import { OverviewTab } from './components/OverviewTab';
import { ScoreBanner } from './components/ScoreBanner';
import { StrategyBar } from './components/StrategyBar';
import { RepoStructureDiffTab, SingleFileDiffTab } from './components/StructureDiffTab';
import { TuningDrawer } from './components/TuningDrawer';
import { downloadRepoZip, downloadSingleFileBundle } from './engine/exporter';
import { ingestFileList, ingestGithubRepo } from './engine/ingest';
import { analyzeRepository, scoreRepository } from './engine/repoAnalyzer';
import { runAllRepoStrategies } from './engine/repoStrategies';
import type { SampleFilePreset, SampleRepoPreset } from './engine/samples';
import { analyzeSingleFile, scoreSingleFile } from './engine/singleFileAnalyzer';
import { runAllSingleFileStrategies } from './engine/singleFileStrategies';
import type {
  AnalysisMode,
  RepoAnalysis,
  SingleFileAnalysis,
  TuningOptions,
  VirtualFile,
} from './engine/types';
import { DEFAULT_WEIGHTS, formatBytes } from './engine/utils';

type WorkspaceTab = 'plan' | 'diff' | 'export';

const INITIAL_TUNING: TuningOptions = {
  weights: { ...DEFAULT_WEIGHTS },
  targetBranchingFactor: 6,
  maxDepthLimit: 2,
  splitGodFiles: true,
  eliminateBarrels: true,
};

export function App() {
  const [mode, setMode] = useState<AnalysisMode>('repo');
  const [tuning, setTuning] = useState<TuningOptions>(INITIAL_TUNING);
  const [tuningOpen, setTuningOpen] = useState(false);
  const [tab, setTab] = useState<WorkspaceTab>('plan');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [repoAnalysis, setRepoAnalysis] = useState<RepoAnalysis | null>(null);
  const [selectedRepoStrategyId, setSelectedRepoStrategyId] = useState('parse-optimal');

  const [fileAnalysis, setFileAnalysis] = useState<SingleFileAnalysis | null>(null);
  const [selectedFileStrategyId, setSelectedFileStrategyId] = useState('file-parse-optimal');
  const [returnToRepo, setReturnToRepo] = useState(false);

  const scoredRepo = useMemo(() => {
    if (!repoAnalysis) return null;
    return { ...repoAnalysis, scores: scoreRepository(repoAnalysis.metrics, tuning.weights) };
  }, [repoAnalysis, tuning.weights]);

  const repoStrategies = useMemo(
    () => (scoredRepo ? runAllRepoStrategies(scoredRepo, tuning) : []),
    [scoredRepo, tuning],
  );
  const activeRepoStrategy =
    repoStrategies.find((s) => s.id === selectedRepoStrategyId) ?? repoStrategies[0] ?? null;

  const scoredFile = useMemo(() => {
    if (!fileAnalysis) return null;
    return { ...fileAnalysis, scores: scoreSingleFile(fileAnalysis.profile, tuning.weights) };
  }, [fileAnalysis, tuning.weights]);

  const fileStrategies = useMemo(
    () => (scoredFile ? runAllSingleFileStrategies(scoredFile, tuning) : []),
    [scoredFile, tuning],
  );
  const activeFileStrategy =
    fileStrategies.find((s) => s.id === selectedFileStrategyId) ?? fileStrategies[0] ?? null;

  const handleFilesSelected = async (list: FileList | File[], forceMode?: AnalysisMode) => {
    setError(null);
    setIsLoading(true);
    try {
      const arr = Array.from(list);
      const isSingleNonZip =
        arr.length === 1 && !arr[0].name.toLowerCase().endsWith('.zip') && forceMode !== 'repo';
      if (forceMode === 'file' || isSingleNonZip) {
        const content = await arr[0].text();
        setFileAnalysis(analyzeSingleFile(arr[0].name, content, tuning.weights));
        setSelectedFileStrategyId('file-parse-optimal');
        setReturnToRepo(false);
        setMode('file');
        setTab('plan');
      } else {
        const { name, files } = await ingestFileList(arr);
        if (files.length === 0) throw new Error('No readable files found.');
        setRepoAnalysis(analyzeRepository(name, 'upload', files, tuning.weights));
        setSelectedRepoStrategyId('parse-optimal');
        setMode('repo');
        setTab('plan');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to read files.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGithubLoad = async (url: string) => {
    setError(null);
    setIsLoading(true);
    try {
      const { name, files, source } = await ingestGithubRepo(url);
      if (files.length === 0) throw new Error('Repository appears empty.');
      setRepoAnalysis(analyzeRepository(name, source, files, tuning.weights));
      setSelectedRepoStrategyId('parse-optimal');
      setMode('repo');
      setTab('plan');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not fetch repository.');
    } finally {
      setIsLoading(false);
    }
  };

  const handlePasteSubmit = (fileName: string, content: string) => {
    setError(null);
    setFileAnalysis(analyzeSingleFile(fileName, content, tuning.weights));
    setSelectedFileStrategyId('file-parse-optimal');
    setReturnToRepo(false);
    setMode('file');
    setTab('plan');
  };

  const handleLoadSampleRepo = (preset: SampleRepoPreset) => {
    setError(null);
    setRepoAnalysis(analyzeRepository(preset.name, `sample:${preset.id}`, preset.files(), tuning.weights));
    setSelectedRepoStrategyId('parse-optimal');
    setMode('repo');
    setTab('plan');
  };

  const handleLoadSampleFile = (preset: SampleFilePreset) => {
    setError(null);
    setFileAnalysis(analyzeSingleFile(preset.fileName, preset.content(), tuning.weights));
    setSelectedFileStrategyId('file-parse-optimal');
    setReturnToRepo(false);
    setMode('file');
    setTab('plan');
  };

  const handleInspectFile = (vf: VirtualFile) => {
    setFileAnalysis(analyzeSingleFile(vf.path, vf.content, tuning.weights));
    setSelectedFileStrategyId('file-parse-optimal');
    setReturnToRepo(true);
    setMode('file');
    setTab('plan');
  };

  const handleReset = () => {
    if (mode === 'repo') setRepoAnalysis(null);
    else {
      setFileAnalysis(null);
      setReturnToRepo(false);
    }
    setTuningOpen(false);
    setError(null);
  };

  const hasActive =
    mode === 'repo'
      ? Boolean(scoredRepo && activeRepoStrategy)
      : Boolean(scoredFile && activeFileStrategy);

  const handleExport = () => {
    if (mode === 'repo' && scoredRepo && activeRepoStrategy) {
      void downloadRepoZip(scoredRepo, activeRepoStrategy);
    } else if (mode === 'file' && scoredFile && activeFileStrategy) {
      void downloadSingleFileBundle(scoredFile, activeFileStrategy);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#0A0A0A]">
      <Header
        mode={mode}
        hasActiveAnalysis={hasActive}
        onModeSwitch={(next) => {
          setMode(next);
          setTab('plan');
        }}
        onReset={handleReset}
        onExport={hasActive ? handleExport : undefined}
        exportLabel={mode === 'repo' ? 'Export .zip' : 'Export'}
      />

      {!hasActive ? (
        <IntakeView
          mode={mode}
          onModeChange={setMode}
          onFilesSelected={handleFilesSelected}
          onGithubLoad={handleGithubLoad}
          onPasteSubmit={handlePasteSubmit}
          onLoadSampleRepo={handleLoadSampleRepo}
          onLoadSampleFile={handleLoadSampleFile}
          isLoading={isLoading}
          error={error}
        />
      ) : (
        <main className="mx-auto max-w-5xl space-y-10 px-6 py-12 pb-24">
          {mode === 'file' && returnToRepo && scoredRepo && (
            <button
              onClick={() => {
                setMode('repo');
                setTab('diff');
              }}
              className="transition-soft inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#0A0A0A]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to {scoredRepo.name}
            </button>
          )}

          {mode === 'repo' && scoredRepo && activeRepoStrategy && (
            <ScoreBanner
              title={scoredRepo.name}
              meta={`${scoredRepo.metrics.totalFiles} files · ${scoredRepo.metrics.totalEdges} edges · ${formatBytes(scoredRepo.metrics.totalBytes)}`}
              beforeScore={scoredRepo.scores}
              afterScore={activeRepoStrategy.scores}
              beforeParseMs={scoredRepo.metrics.estimatedParseMs}
              afterParseMs={activeRepoStrategy.restructuredMetrics.estimatedParseMs}
              strategyName={activeRepoStrategy.name}
              isDefaultStrategy={activeRepoStrategy.isDefault}
              extraStatLabel="Max Depth"
              extraStatValue={`${activeRepoStrategy.restructuredMetrics.maxDepth} (was ${scoredRepo.metrics.maxDepth})`}
            />
          )}

          {mode === 'file' && scoredFile && activeFileStrategy && (
            <ScoreBanner
              title={scoredFile.fileName}
              meta={`${scoredFile.profile.detectedShape} · ${formatBytes(scoredFile.profile.sizeBytes)}`}
              beforeScore={scoredFile.scores}
              afterScore={activeFileStrategy.scores}
              beforeParseMs={activeFileStrategy.benchmark.parseMsBefore}
              afterParseMs={activeFileStrategy.benchmark.parseMsAfter}
              strategyName={activeFileStrategy.name}
              isDefaultStrategy={activeFileStrategy.isDefault}
              extraStatLabel="Access"
              extraStatValue={activeFileStrategy.accessComplexity.split('·')[0].trim()}
            />
          )}

          {mode === 'repo' && scoredRepo && activeRepoStrategy && (
            <StrategyBar
              selectedId={activeRepoStrategy.id}
              onSelect={setSelectedRepoStrategyId}
              items={repoStrategies.map((s) => ({
                id: s.id,
                shortLabel: s.shortLabel,
                isDefault: s.isDefault,
                score: s.scores.overall,
                parseMs: s.restructuredMetrics.estimatedParseMs,
                parseSavedPct: s.parseTimeSavedPct,
              }))}
            />
          )}

          {mode === 'file' && scoredFile && activeFileStrategy && (
            <StrategyBar
              selectedId={activeFileStrategy.id}
              onSelect={setSelectedFileStrategyId}
              items={fileStrategies.map((s) => ({
                id: s.id,
                shortLabel: s.shortLabel,
                isDefault: s.isDefault,
                score: s.scores.overall,
                parseMs: s.benchmark.parseMsAfter,
                parseSavedPct: s.benchmark.parseSpeedupPct,
              }))}
            />
          )}

          {/* 3 Essential Tabs + Quiet Tune Toggle */}
          <div className="flex items-center justify-between border-b border-[#E5E5E5]">
            <div className="flex items-center gap-8">
              {([
                { id: 'plan', label: 'Plan' },
                { id: 'diff', label: 'Diff' },
                { id: 'export', label: 'Export' },
              ] as const).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setTab(item.id)}
                    className={`transition-soft relative pb-3.5 text-xs font-medium ${
                      active ? 'text-[#0A0A0A]' : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
                    }`}
                  >
                    {item.label}
                    <span
                      className={`transition-soft absolute inset-x-0 bottom-[-1px] h-[1.5px] bg-[#0A0A0A] ${
                        active ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <button
              onClick={() => setTuningOpen((v) => !v)}
              className={`transition-soft inline-flex items-center gap-1.5 pb-3.5 text-xs font-medium ${
                tuningOpen ? 'text-[#0A0A0A]' : 'text-[#8A8A8A] hover:text-[#0A0A0A]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Tune
            </button>
          </div>

          <TuningDrawer open={tuningOpen} tuning={tuning} onChange={setTuning} />

          {/* Active Tab Content */}
          {mode === 'repo' && scoredRepo && activeRepoStrategy && (
            <>
              {tab === 'plan' && (
                <OverviewTab
                  tagline={activeRepoStrategy.tagline}
                  algorithmName={activeRepoStrategy.algorithmName}
                  complexityClass={activeRepoStrategy.complexityClass}
                  bottlenecks={scoredRepo.bottlenecks}
                  steps={activeRepoStrategy.steps}
                  currentParseMs={scoredRepo.metrics.estimatedParseMs}
                  comparisonRows={repoStrategies.map((s) => ({
                    name: s.shortLabel,
                    score: s.scores.overall,
                    parseMs: s.restructuredMetrics.estimatedParseMs,
                    isActive: s.id === activeRepoStrategy.id,
                    isDefault: s.isDefault,
                  }))}
                  graph={{
                    files: activeRepoStrategy.restructuredFiles,
                    edges: activeRepoStrategy.restructuredEdges,
                    nodeMetrics: activeRepoStrategy.restructuredNodeMetrics,
                  }}
                />
              )}
              {tab === 'diff' && (
                <RepoStructureDiffTab
                  originalFiles={scoredRepo.files}
                  restructuredFiles={activeRepoStrategy.restructuredFiles}
                  moves={activeRepoStrategy.moves}
                  onOptimizeSingleFile={handleInspectFile}
                />
              )}
              {tab === 'export' && (
                <RepoExportTab
                  analysis={scoredRepo}
                  strategy={activeRepoStrategy}
                  allStrategies={repoStrategies}
                  onSelectStrategy={setSelectedRepoStrategyId}
                />
              )}
            </>
          )}

          {mode === 'file' && scoredFile && activeFileStrategy && (
            <>
              {tab === 'plan' && (
                <OverviewTab
                  tagline={activeFileStrategy.tagline}
                  algorithmName={activeFileStrategy.algorithmName}
                  complexityClass={activeFileStrategy.accessComplexity}
                  bottlenecks={scoredFile.bottlenecks}
                  steps={activeFileStrategy.steps}
                  currentParseMs={activeFileStrategy.benchmark.parseMsBefore}
                  comparisonRows={fileStrategies.map((s) => ({
                    name: s.shortLabel,
                    score: s.scores.overall,
                    parseMs: s.benchmark.parseMsAfter,
                    isActive: s.id === activeFileStrategy.id,
                    isDefault: s.isDefault,
                  }))}
                />
              )}
              {tab === 'diff' && (
                <SingleFileDiffTab analysis={scoredFile} strategy={activeFileStrategy} />
              )}
              {tab === 'export' && (
                <SingleFileExportTab
                  analysis={scoredFile}
                  strategy={activeFileStrategy}
                  allStrategies={fileStrategies}
                  onSelectStrategy={setSelectedFileStrategyId}
                />
              )}
            </>
          )}
        </main>
      )}
    </div>
  );
}

export default App;
