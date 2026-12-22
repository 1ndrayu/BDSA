export type AnalysisMode = 'repo' | 'file';

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type FileCategory =
  | 'code'
  | 'config'
  | 'data'
  | 'style'
  | 'markup'
  | 'test'
  | 'docs'
  | 'asset'
  | 'entry'
  | 'other';

export interface VirtualFile {
  path: string;
  content: string;
  sizeBytes: number;
  lines: number;
  ext: string;
  language: string;
  category: FileCategory;
  isBarrel: boolean;
  isBinaryPlaceholder?: boolean;
}

export interface ImportEdge {
  from: string;
  to: string;
  specifier: string;
  kind: 'import' | 'require' | 'export' | 'dynamic' | 'style' | 'python';
  line: number;
}

export interface FileNodeMetrics {
  path: string;
  depth: number;
  sizeBytes: number;
  lines: number;
  complexity: number;
  nestingDepth: number;
  entropy: number;
  fanIn: number;
  fanOut: number;
  instability: number; // Ce / (Ca + Ce)
  inCycle: boolean;
  cycleId: number | null;
  clusterId: number;
  clusterName: string;
  tier: number;
  isOrphan: boolean;
  isGodFile: boolean;
  isBarrel: boolean;
  parseCostMs: number;
  tokenEstimate: number;
  exportsCount: number;
  functionsCount: number;
}

export interface ScoreBreakdown {
  overall: number; // 0-100
  grade: string; // A+ .. F
  parsingEfficiency: number;
  lookupLatency: number;
  cohesionCoupling: number;
  memoryEntropy: number;
  maintainability: number;
  aiReadiness: number;
}

export interface ScoringWeights {
  parsingEfficiency: number;
  lookupLatency: number;
  cohesionCoupling: number;
  memoryEntropy: number;
  maintainability: number;
  aiReadiness: number;
}

export interface TuningOptions {
  weights: ScoringWeights;
  targetBranchingFactor: number; // For B-Tree balanced hierarchy / chunking
  maxDepthLimit: number;
  splitGodFiles: boolean;
  eliminateBarrels: boolean;
}

export interface Bottleneck {
  id: string;
  title: string;
  description: string;
  severity: Severity;
  impactMs: number;
  scorePenalty: number;
  category: keyof Omit<ScoreBreakdown, 'overall' | 'grade'>;
  affectedItems: string[];
  recommendation: string;
}

export interface RepoMetrics {
  totalFiles: number;
  totalDirectories: number;
  totalBytes: number;
  totalLines: number;
  totalTokens: number;
  maxDepth: number;
  avgDepth: number;
  maxBranching: number;
  avgBranching: number;
  cycleCount: number;
  cycles: string[][];
  orphanFiles: string[];
  godFiles: string[];
  barrelFiles: string[];
  duplicatePairs: { a: string; b: string; similarity: number }[];
  crossBoundaryEdges: number;
  totalEdges: number;
  modularity: number; // 0-1
  avgFanIn: number;
  avgFanOut: number;
  avgEntropy: number;
  estimatedParseMs: number;
  estimatedLookupHops: number;
  languageStats: { language: string; files: number; bytes: number; color: string }[];
  categoryStats: { category: FileCategory; files: number; bytes: number }[];
}

export interface RepoAnalysis {
  id: string;
  name: string;
  source: string;
  files: VirtualFile[];
  edges: ImportEdge[];
  nodeMetrics: Record<string, FileNodeMetrics>;
  metrics: RepoMetrics;
  scores: ScoreBreakdown;
  bottlenecks: Bottleneck[];
  aiSummary: string;
}

export type RepoStrategyId =
  | 'parse-optimal'
  | 'flat-index'
  | 'feature-sliced'
  | 'clean-layered'
  | 'dag-tiered'
  | 'btree-balanced'
  | 'monorepo-hot-cold';

export interface FileMoveAction {
  from: string;
  to: string;
  reason: string;
  rewrittenImports: number;
  action: 'move' | 'keep' | 'split' | 'remove-barrel';
  group: string;
  splitSource?: string;
}

export interface RepoStrategyResult {
  id: RepoStrategyId;
  name: string;
  shortLabel: string;
  isDefault: boolean;
  tagline: string;
  bestFor: string;
  algorithmName: string;
  complexityClass: string;
  pros: string[];
  tradeoffs: string[];
  moves: FileMoveAction[];
  restructuredFiles: VirtualFile[];
  restructuredEdges: ImportEdge[];
  restructuredMetrics: RepoMetrics;
  restructuredNodeMetrics: Record<string, FileNodeMetrics>;
  scores: ScoreBreakdown;
  parseTimeSavedMs: number;
  parseTimeSavedPct: number;
  scoreDelta: number;
  depthDelta: number;
  lookupHopsDelta: number;
  steps: { title: string; detail: string; impact: string }[];
  synthesizedRationale?: string;
  appliedSubStrategies?: string[];
  barrelFilesEliminated: number;
  godFilesSplit: number;
  rewrittenImportCount: number;
}

// ============================================================
// Single-File Data Structure Optimization Types
// ============================================================

export type SingleFileFormat = 'json' | 'csv' | 'code' | 'yaml' | 'xml' | 'text';

export interface SingleFileProfile {
  format: SingleFileFormat;
  language: string;
  sizeBytes: number;
  lines: number;
  tokenEstimate: number;
  entropy: number;
  maxDepth: number;
  avgDepth: number;
  recordCount: number;
  keyCount: number;
  uniqueKeys: number;
  repeatedKeyRatio: number; // 0-1
  repeatedValueRatio: number; // 0-1
  nullRatio: number; // 0-1
  schemaUniformity: number; // 0-1
  primaryKeyCandidate: string | null;
  categoricalFields: { field: string; uniqueCount: number; totalCount: number; ratio: number }[];
  nestedObjectFields: string[];
  nestingComplexity: number;
  linearScanPatterns: { line: number; snippet: string; suggestion: string }[];
  longFunctions: { name: string; lines: number; startLine: number }[];
  branchHeavyBlocks: { line: number; branches: number; snippet: string }[];
  duplicateLiterals: { literal: string; count: number }[];
  estimatedParseMs: number;
  measuredParseMs: number;
  measuredLookupMs: number;
  detectedShape: string;
  accessComplexity: string;
  columnNames: string[];
}

export interface SingleFileAnalysis {
  id: string;
  fileName: string;
  content: string;
  profile: SingleFileProfile;
  scores: ScoreBreakdown;
  bottlenecks: Bottleneck[];
  aiSummary: string;
}

export type SingleFileStrategyId =
  | 'file-parse-optimal'
  | 'columnar-soa'
  | 'normalized-relational'
  | 'dictionary-interned'
  | 'hash-indexed-map'
  | 'prefix-trie'
  | 'btree-chunks'
  | 'modular-split';

export interface SingleFileBenchmark {
  parseMsBefore: number;
  parseMsAfter: number;
  parseSpeedupPct: number;
  lookupMsBefore: number;
  lookupMsAfter: number;
  lookupSpeedupPct: number;
  bytesBefore: number;
  bytesAfter: number;
  bytesDeltaPct: number;
  depthBefore: number;
  depthAfter: number;
  iterations: number;
  isEmpirical: boolean;
}

export interface SingleFileArtifact {
  name: string;
  path: string;
  content: string;
  role: string;
}

export interface SingleFileStrategyResult {
  id: SingleFileStrategyId;
  name: string;
  shortLabel: string;
  isDefault: boolean;
  tagline: string;
  bestFor: string;
  algorithmName: string;
  accessComplexity: string;
  pros: string[];
  tradeoffs: string[];
  transformedContent: string;
  transformedFormat: string;
  artifacts: SingleFileArtifact[]; // For modular split or multi-table export
  schemaPreview: string; // Generated TypeScript interfaces or schema summary
  scores: ScoreBreakdown;
  scoreDelta: number;
  benchmark: SingleFileBenchmark;
  steps: { title: string; detail: string; impact: string }[];
  topologySummary: {
    kind: 'soa' | 'normalized' | 'dict' | 'hashmap' | 'trie' | 'btree' | 'modular';
    label: string;
    nodes: { id: string; title: string; subtitle: string; detail: string; badge?: string }[];
    edges: { from: string; to: string; label?: string }[];
  };
  synthesizedRationale?: string;
}
