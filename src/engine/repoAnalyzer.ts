import {
  computeDirectoryModularity,
  computeTopologicalTiers,
  detectFeatureClusters,
  findDependencyCycles,
} from './graphAnalysis';
import { analyzeCodeMetrics, extractImportEdges } from './importParser';
import type {
  Bottleneck,
  FileCategory,
  FileNodeMetrics,
  ImportEdge,
  RepoAnalysis,
  RepoMetrics,
  ScoreBreakdown,
  ScoringWeights,
  VirtualFile,
} from './types';
import {
  DEFAULT_WEIGHTS,
  LANGUAGE_COLORS,
  basename,
  clamp,
  computeOverallScore,
  dirname,
  estimateTokens,
  getDepth,
  normalizePath,
  shannonEntropy,
  stringSimilarity,
  stripExt,
} from './utils';

export function computeRepoMetricsAndNodes(
  rawFiles: VirtualFile[],
  providedEdges?: ImportEdge[],
): {
  files: VirtualFile[];
  edges: ImportEdge[];
  nodeMetrics: Record<string, FileNodeMetrics>;
  metrics: RepoMetrics;
} {
  const files = rawFiles.map((f) => ({ ...f, path: normalizePath(f.path) }));
  const paths = files.map((f) => f.path);
  const edges = providedEdges ?? extractImportEdges(files);

  const fanInMap = new Map<string, number>();
  const fanOutMap = new Map<string, number>();
  for (const p of paths) {
    fanInMap.set(p, 0);
    fanOutMap.set(p, 0);
  }
  for (const e of edges) {
    fanOutMap.set(e.from, (fanOutMap.get(e.from) ?? 0) + 1);
    fanInMap.set(e.to, (fanInMap.get(e.to) ?? 0) + 1);
  }

  const cycles = findDependencyCycles(paths, edges);
  const cycleLookup = new Map<string, number>();
  cycles.forEach((cyc, idx) => cyc.forEach((p) => cycleLookup.set(p, idx)));

  const tierMap = computeTopologicalTiers(paths, edges);
  const { clusterId, clusterName } = detectFeatureClusters(paths, edges);
  const { modularity, crossBoundaryEdges } = computeDirectoryModularity(paths, edges);

  // Directory branching statistics
  const dirChildren = new Map<string, Set<string>>();
  const allDirs = new Set<string>();
  for (const p of paths) {
    const parts = p.split('/');
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      const parent = cur || '.';
      const childDir = cur ? `${cur}/${parts[i]}` : parts[i];
      allDirs.add(childDir);
      if (!dirChildren.has(parent)) dirChildren.set(parent, new Set());
      dirChildren.get(parent)!.add(parts[i]);
      cur = childDir;
    }
    const leafParent = dirname(p) || '.';
    if (!dirChildren.has(leafParent)) dirChildren.set(leafParent, new Set());
    dirChildren.get(leafParent)!.add(basename(p));
  }

  const branchCounts = [...dirChildren.values()].map((s) => s.size);
  const maxBranching = branchCounts.length ? Math.max(...branchCounts) : 0;
  const avgBranching = branchCounts.length
    ? Number((branchCounts.reduce((a, b) => a + b, 0) / branchCounts.length).toFixed(2))
    : 0;

  // Duplicate / near-duplicate filename detection
  const duplicatePairs: { a: string; b: string; similarity: number }[] = [];
  for (let i = 0; i < files.length && duplicatePairs.length < 12; i++) {
    if (files[i].category === 'config' || files[i].isBarrel) continue;
    const stemA = stripExt(basename(files[i].path)).toLowerCase();
    if (stemA.length < 4) continue;
    for (let j = i + 1; j < files.length && duplicatePairs.length < 12; j++) {
      if (files[j].category === 'config' || files[j].isBarrel) continue;
      const stemB = stripExt(basename(files[j].path)).toLowerCase();
      if (stemB.length < 4) continue;
      const sim = stringSimilarity(stemA, stemB);
      if (sim >= 0.82 && files[i].ext === files[j].ext) {
        duplicatePairs.push({ a: files[i].path, b: files[j].path, similarity: Number(sim.toFixed(2)) });
      }
    }
  }

  const nodeMetrics: Record<string, FileNodeMetrics> = {};
  const orphanFiles: string[] = [];
  const godFiles: string[] = [];
  const barrelFiles: string[] = [];

  let totalBytes = 0;
  let totalLines = 0;
  let totalTokens = 0;
  let totalDepth = 0;
  let maxDepth = 0;
  let totalEntropy = 0;
  let totalParseMs = 0;
  let totalFanIn = 0;
  let totalFanOut = 0;

  const langMap = new Map<string, { files: number; bytes: number }>();
  const catMap = new Map<FileCategory, { files: number; bytes: number }>();

  for (const f of files) {
    const depth = getDepth(f.path);
    const fanIn = fanInMap.get(f.path) ?? 0;
    const fanOut = fanOutMap.get(f.path) ?? 0;
    const instability = fanIn + fanOut > 0 ? Number((fanOut / (fanIn + fanOut)).toFixed(2)) : 0;
    const code = analyzeCodeMetrics(f.content, f.ext);
    const entropy = f.isBinaryPlaceholder ? 7.5 : shannonEntropy(f.content);
    const tokenEstimate = f.isBinaryPlaceholder ? 0 : estimateTokens(f.content);

    const isOrphan =
      (f.category === 'code' || f.category === 'style') &&
      fanIn === 0 &&
      fanOut === 0 &&
      !/(main|index|app|server|cli|vite\.config|setup)\./i.test(basename(f.path));

    const isGodFile =
      (f.category === 'code' || f.category === 'data') &&
      (f.lines >= 260 || f.sizeBytes >= 14000 || (code.complexity >= 28 && f.lines >= 120) || (fanOut >= 7 && f.lines >= 100));

    // Modeled parse cost in ms:
    // filesystem stat + depth traversal + byte parse + AST complexity + barrel hop + cycle resolution
    const traversalMs = 0.08 + depth * 0.065;
    const byteParseMs = (f.sizeBytes / 1024) * (f.category === 'data' ? 0.09 : 0.055);
    const astMs = code.complexity * 0.025 + code.nestingDepth * 0.04;
    const barrelPenalty = f.isBarrel ? 0.28 + fanIn * 0.09 : 0;
    const cyclePenalty = cycleLookup.has(f.path) ? 0.32 : 0;
    const godPenalty = isGodFile ? 0.45 : 0;
    const parseCostMs = Number(
      (traversalMs + byteParseMs + astMs + barrelPenalty + cyclePenalty + godPenalty).toFixed(3),
    );

    if (isOrphan) orphanFiles.push(f.path);
    if (isGodFile) godFiles.push(f.path);
    if (f.isBarrel) barrelFiles.push(f.path);

    totalBytes += f.sizeBytes;
    totalLines += f.lines;
    totalTokens += tokenEstimate;
    totalDepth += depth;
    if (depth > maxDepth) maxDepth = depth;
    totalEntropy += entropy;
    totalParseMs += parseCostMs;
    totalFanIn += fanIn;
    totalFanOut += fanOut;

    const l = langMap.get(f.language) ?? { files: 0, bytes: 0 };
    l.files++;
    l.bytes += f.sizeBytes;
    langMap.set(f.language, l);

    const c = catMap.get(f.category) ?? { files: 0, bytes: 0 };
    c.files++;
    c.bytes += f.sizeBytes;
    catMap.set(f.category, c);

    nodeMetrics[f.path] = {
      path: f.path,
      depth,
      sizeBytes: f.sizeBytes,
      lines: f.lines,
      complexity: code.complexity,
      nestingDepth: code.nestingDepth,
      entropy,
      fanIn,
      fanOut,
      instability,
      inCycle: cycleLookup.has(f.path),
      cycleId: cycleLookup.get(f.path) ?? null,
      clusterId: clusterId.get(f.path) ?? 0,
      clusterName: clusterName.get(f.path) ?? 'core',
      tier: tierMap.get(f.path) ?? 0,
      isOrphan,
      isGodFile,
      isBarrel: f.isBarrel,
      parseCostMs,
      tokenEstimate,
      exportsCount: code.exportsCount,
      functionsCount: code.functionsCount,
    };
  }

  // Barrel resolution chain hops + cross-directory traversal penalty
  const avgDepth = files.length ? Number((totalDepth / files.length).toFixed(2)) : 0;
  const barrelEdgeBonus = edges.filter((e) => nodeMetrics[e.to]?.isBarrel).length * 0.14;
  const crossDirPenaltyMs = crossBoundaryEdges * 0.04;
  const branchingPenaltyMs = maxBranching > 18 ? (maxBranching - 18) * 0.05 : 0;
  const estimatedParseMs = Number(
    (totalParseMs + barrelEdgeBonus + crossDirPenaltyMs + branchingPenaltyMs).toFixed(2),
  );

  // Average lookup hops (O(depth) + barrel indirection + cycle walk)
  const barrelHops = files.length ? (barrelFiles.length / files.length) * 1.9 : 0;
  const crossRatio = edges.length ? crossBoundaryEdges / edges.length : 0;
  const estimatedLookupHops = Number(
    Math.max(1, 1 + avgDepth * 0.65 + barrelHops + crossRatio * 1.1 + cycles.length * 0.35).toFixed(2),
  );

  const languageStats = [...langMap.entries()]
    .map(([language, v]) => ({
      language,
      files: v.files,
      bytes: v.bytes,
      color: LANGUAGE_COLORS[language] ?? '#94A3B8',
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const categoryStats = [...catMap.entries()]
    .map(([category, v]) => ({ category, files: v.files, bytes: v.bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    files,
    edges,
    nodeMetrics,
    metrics: {
      totalFiles: files.length,
      totalDirectories: allDirs.size,
      totalBytes,
      totalLines,
      totalTokens,
      maxDepth,
      avgDepth,
      maxBranching,
      avgBranching,
      cycleCount: cycles.length,
      cycles,
      orphanFiles,
      godFiles,
      barrelFiles,
      duplicatePairs,
      crossBoundaryEdges,
      totalEdges: edges.length,
      modularity,
      avgFanIn: files.length ? Number((totalFanIn / files.length).toFixed(2)) : 0,
      avgFanOut: files.length ? Number((totalFanOut / files.length).toFixed(2)) : 0,
      avgEntropy: files.length ? Number((totalEntropy / files.length).toFixed(2)) : 0,
      estimatedParseMs,
      estimatedLookupHops,
      languageStats,
      categoryStats,
    },
  };
}

export function scoreRepository(
  metrics: RepoMetrics,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
): ScoreBreakdown {
  const n = Math.max(1, metrics.totalFiles);

  // 1. Parsing Efficiency (primary objective)
  const depthPenalty = Math.max(0, metrics.avgDepth - 1.3) * 8.5 + Math.max(0, metrics.maxDepth - 3) * 3.8;
  const barrelPenalty = (metrics.barrelFiles.length / n) * 95 + metrics.barrelFiles.length * 1.6;
  const godPenalty = (metrics.godFiles.length / n) * 85;
  const cyclePenalty = metrics.cycleCount * 6.5;
  const branchPenalty = metrics.maxBranching > 16 ? (metrics.maxBranching - 16) * 1.4 : 0;
  const crossRatio = metrics.totalEdges ? metrics.crossBoundaryEdges / metrics.totalEdges : 0;
  const crossPenalty = crossRatio * 14;
  const parsingEfficiency = clamp(
    98 - depthPenalty - barrelPenalty - godPenalty - cyclePenalty - branchPenalty - crossPenalty,
  );

  // 2. Lookup & Access Latency
  const lookupLatency = clamp(
    99 - (metrics.estimatedLookupHops - 1) * 15 - (metrics.maxDepth > 4 ? (metrics.maxDepth - 4) * 4 : 0),
  );

  // 3. Cohesion & Coupling
  const cohesionCoupling = clamp(
    48 + metrics.modularity * 48 - metrics.cycleCount * 9 - crossRatio * 18,
  );

  // 4. Memory & Storage Entropy
  const dupRatio = metrics.duplicatePairs.length / Math.max(1, n / 3);
  const orphanRatio = metrics.orphanFiles.length / n;
  const idealEntropyPenalty = metrics.avgEntropy < 3.6 ? (3.6 - metrics.avgEntropy) * 12 : 0;
  const memoryEntropy = clamp(94 - dupRatio * 24 - orphanRatio * 38 - idealEntropyPenalty);

  // 5. Maintainability & Discoverability
  const idealBranch = metrics.avgBranching > 14 ? (metrics.avgBranching - 14) * 2.5 : 0;
  const maintainability = clamp(
    95 -
      Math.max(0, metrics.maxDepth - 3) * 5.2 -
      metrics.godFiles.length * 6 -
      metrics.cycleCount * 7 -
      metrics.orphanFiles.length * 1.8 -
      idealBranch,
  );

  // 6. AI Readiness & Context Locality
  const aiReadiness = clamp(
    55 +
      metrics.modularity * 36 -
      Math.max(0, metrics.maxDepth - 3) * 4.5 -
      metrics.barrelFiles.length * 3.5 -
      metrics.godFiles.length * 5,
  );

  return computeOverallScore(
    {
      parsingEfficiency,
      lookupLatency,
      cohesionCoupling,
      memoryEntropy,
      maintainability,
      aiReadiness,
    },
    weights,
  );
}

export function detectRepoBottlenecks(
  metrics: RepoMetrics,
  nodeMetrics: Record<string, FileNodeMetrics>,
): Bottleneck[] {
  const issues: Bottleneck[] = [];

  if (metrics.maxDepth >= 4 || metrics.avgDepth >= 2.6) {
    const deepFiles = Object.values(nodeMetrics)
      .filter((n) => n.depth >= 4)
      .sort((a, b) => b.depth - a.depth)
      .slice(0, 6)
      .map((n) => `${n.path} (depth ${n.depth})`);
    issues.push({
      id: 'deep-nesting',
      title: `Excessive directory nesting (max depth ${metrics.maxDepth})`,
      description: `Average file path traverses ${metrics.avgDepth} directories. Deep hierarchies force bundlers, parsers, and AI agents into repeated filesystem stat() calls and fragile relative imports (../../../).`,
      severity: metrics.maxDepth >= 5 ? 'critical' : 'high',
      impactMs: Number((metrics.totalFiles * Math.max(0, metrics.avgDepth - 1.5) * 0.065).toFixed(2)),
      scorePenalty: Math.round(Math.max(0, metrics.avgDepth - 1.3) * 8),
      category: 'parsingEfficiency',
      affectedItems: deepFiles,
      recommendation: 'Flatten paths to depth 1–2 using Parse-Time Optimal or Flat O(1) Index layout.',
    });
  }

  if (metrics.barrelFiles.length > 0) {
    issues.push({
      id: 'barrel-bloat',
      title: `${metrics.barrelFiles.length} barrel re-export file${metrics.barrelFiles.length > 1 ? 's' : ''} inflating parse graphs`,
      description: `Barrel index files force module parsers to eagerly load and resolve entire subtrees even when a consumer imports a single symbol.`,
      severity: metrics.barrelFiles.length >= 3 ? 'high' : 'medium',
      impactMs: Number((metrics.barrelFiles.length * 0.65).toFixed(2)),
      scorePenalty: Math.min(24, metrics.barrelFiles.length * 6),
      category: 'lookupLatency',
      affectedItems: metrics.barrelFiles.slice(0, 6),
      recommendation: 'Eliminate barrel files and rewrite consumers to direct leaf module imports.',
    });
  }

  if (metrics.cycleCount > 0) {
    issues.push({
      id: 'circular-deps',
      title: `${metrics.cycleCount} circular dependency cycle${metrics.cycleCount > 1 ? 's' : ''} detected (Tarjan SCC)`,
      description: `Cyclic import graphs break deterministic topological sorting, defeat tree-shaking, and trigger recursive parse stalls.`,
      severity: 'critical',
      impactMs: Number((metrics.cycleCount * 0.95).toFixed(2)),
      scorePenalty: metrics.cycleCount * 9,
      category: 'cohesionCoupling',
      affectedItems: metrics.cycles.map((c) => c.join(' ⇄ ')).slice(0, 5),
      recommendation: 'Extract shared types/utilities into a Tier-0 foundation layer via DAG-Tiered or Clean Architecture.',
    });
  }

  if (metrics.godFiles.length > 0) {
    issues.push({
      id: 'god-files',
      title: `${metrics.godFiles.length} monolithic "god file${metrics.godFiles.length > 1 ? 's' : ''}" spiking AST parse cost`,
      description: `Oversized files with dense branching complexity dominate parser CPU time and pollute context windows.`,
      severity: 'high',
      impactMs: Number((metrics.godFiles.length * 0.85).toFixed(2)),
      scorePenalty: Math.min(22, metrics.godFiles.length * 6),
      category: 'parsingEfficiency',
      affectedItems: metrics.godFiles.slice(0, 6),
      recommendation: 'Split monolithic files into cohesive single-responsibility sub-modules (≤160 lines each).',
    });
  }

  if (metrics.totalEdges >= 4 && metrics.crossBoundaryEdges / metrics.totalEdges >= 0.45) {
    const pct = Math.round((metrics.crossBoundaryEdges / metrics.totalEdges) * 100);
    issues.push({
      id: 'cross-boundary-coupling',
      title: `${pct}% of imports cross top-level directory boundaries`,
      description: `Low structural locality (modularity ${Math.round(metrics.modularity * 100)}%) scatters related code across folders, increasing traversal latency and cognitive load.`,
      severity: pct >= 65 ? 'high' : 'medium',
      impactMs: Number((metrics.crossBoundaryEdges * 0.04).toFixed(2)),
      scorePenalty: 12,
      category: 'cohesionCoupling',
      affectedItems: [`${metrics.crossBoundaryEdges} of ${metrics.totalEdges} internal edges cross boundaries`],
      recommendation: 'Re-cluster files into cohesive vertical slices using Feature-Sliced or Label-Propagation grouping.',
    });
  }

  if (metrics.orphanFiles.length > 0) {
    issues.push({
      id: 'orphan-files',
      title: `${metrics.orphanFiles.length} unreferenced / orphan file${metrics.orphanFiles.length > 1 ? 's' : ''}`,
      description: `These code or style files have zero internal incoming or outgoing dependency edges and still contribute to directory scans.`,
      severity: 'low',
      impactMs: Number((metrics.orphanFiles.length * 0.14).toFixed(2)),
      scorePenalty: Math.min(12, metrics.orphanFiles.length * 2),
      category: 'memoryEntropy',
      affectedItems: metrics.orphanFiles.slice(0, 6),
      recommendation: 'Isolate cold/legacy files outside the hot parse graph or verify whether they are dead code.',
    });
  }

  if (metrics.duplicatePairs.length > 0) {
    issues.push({
      id: 'duplicate-names',
      title: `${metrics.duplicatePairs.length} near-duplicate file pair${metrics.duplicatePairs.length > 1 ? 's' : ''} detected`,
      description: `Files with highly similar stems (Levenshtein similarity ≥ 0.82) suggest redundant logic, version copies, or ambiguous naming.`,
      severity: 'medium',
      impactMs: Number((metrics.duplicatePairs.length * 0.12).toFixed(2)),
      scorePenalty: Math.min(10, metrics.duplicatePairs.length * 3),
      category: 'memoryEntropy',
      affectedItems: metrics.duplicatePairs.slice(0, 5).map((d) => `${d.a} ≈ ${d.b} (${Math.round(d.similarity * 100)}%)`),
      recommendation: 'Consolidate overlapping modules or disambiguate names with deterministic feature prefixes.',
    });
  }

  return issues.sort((a, b) => b.impactMs - a.impactMs);
}

export function analyzeRepository(
  name: string,
  source: string,
  rawFiles: VirtualFile[],
  weights: ScoringWeights = DEFAULT_WEIGHTS,
): RepoAnalysis {
  const { files, edges, nodeMetrics, metrics } = computeRepoMetricsAndNodes(rawFiles);
  const scores = scoreRepository(metrics, weights);
  const bottlenecks = detectRepoBottlenecks(metrics, nodeMetrics);

  const topIssue = bottlenecks[0];
  const aiSummary = topIssue
    ? `Scanned ${metrics.totalFiles} files across ${metrics.totalDirectories} directories (${metrics.totalEdges} internal import edges). Primary parse-time bottleneck: ${topIssue.title.toLowerCase()} (~${topIssue.impactMs.toFixed(2)} ms penalty). By default, BDSA synthesizes a Parse-Time Optimal restructure to flatten hot paths, eliminate barrel indirection, and boost structural cohesion.`
    : `Scanned ${metrics.totalFiles} files across ${metrics.totalDirectories} directories. Structure is already fairly lean (${scores.overall}/100). Explore alternative architectures below to optimize for specific access patterns such as O(1) flat lookup, vertical slicing, or DAG tiering.`;

  return {
    id: `repo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    source,
    files,
    edges,
    nodeMetrics,
    metrics,
    scores,
    bottlenecks,
    aiSummary,
  };
}
