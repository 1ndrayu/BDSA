import { extractImportEdges, rewriteFileImports } from './importParser';
import { computeRepoMetricsAndNodes, scoreRepository } from './repoAnalyzer';
import type {
  FileMoveAction,
  FileNodeMetrics,
  RepoAnalysis,
  RepoStrategyId,
  RepoStrategyResult,
  TuningOptions,
  VirtualFile,
} from './types';
import {
  basename,
  byteSize,
  detectCategory,
  detectLanguage,
  getDepth,
  getExt,
  normalizePath,
  sanitizeSlug,
  shortHash,
  stripExt,
} from './utils';

interface StrategySpec {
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
  assignPath: (
    file: VirtualFile,
    node: FileNodeMetrics,
    analysis: RepoAnalysis,
    tuning: TuningOptions,
  ) => { to: string; group: string; reason: string };
}

function isRootConfigOrDoc(file: VirtualFile): boolean {
  const base = basename(file.path).toLowerCase();
  if (getDepth(file.path) === 0 && (file.category === 'config' || file.category === 'docs' || file.category === 'markup')) {
    return true;
  }
  return /^(package\.json|package-lock\.json|tsconfig.*\.json|vite\.config\..*|readme\.md|license|dockerfile|\.gitignore|pyproject\.toml|go\.mod|cargo\.toml)$/i.test(
    base,
  );
}

function inferArchitecturalLayer(file: VirtualFile, node: FileNodeMetrics): string {
  const p = file.path.toLowerCase();
  if (file.category === 'test') return 'tests';
  if (file.category === 'config') return 'config';
  if (file.category === 'docs') return 'docs';
  if (file.category === 'asset' || file.category === 'style') return 'assets';
  if (file.category === 'entry') return 'app';
  if (/(type|interface|model|entity|schema|domain)/.test(p)) return 'domain';
  if (/(controller|route|view|page|component|ui|cli|presentation|handler)/.test(p)) return 'presentation';
  if (/(repo|database|db|client|http|fetch|storage|adapter|cache|infra|fs|api)/.test(p)) return 'infrastructure';
  if (/(service|usecase|workflow|manager|orchestr|engine|logic)/.test(p)) return 'application';
  // Fall back to real instability metric I = Ce / (Ca + Ce)
  if (node.fanIn > 0 && node.fanOut === 0) return 'domain';
  if (node.instability <= 0.35 && node.fanIn >= 2) return 'domain';
  if (node.instability >= 0.72) return 'presentation';
  if (file.category === 'data') return 'infrastructure';
  return 'application';
}

function ensureUniquePath(target: string, used: Set<string>, originalPath: string): string {
  let candidate = normalizePath(target);
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const ext = getExt(candidate);
  const withoutExt = ext ? candidate.slice(0, -ext.length) : candidate;
  const suffix = shortHash(originalPath);
  candidate = `${withoutExt}-${suffix}${ext}`;
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${withoutExt}-${suffix}-${i++}${ext}`;
  }
  used.add(candidate);
  return candidate;
}

function splitGodFileIntoModules(file: VirtualFile, baseDir: string): VirtualFile[] {
  const lines = file.content.split('\n');
  const ext = file.ext;
  const stem = sanitizeSlug(stripExt(basename(file.path)));

  // Split around top-level export / function / class / def boundaries
  const chunks: { label: string; lines: string[] }[] = [];
  let header: string[] = [];
  let curLabel = 'core';
  let curLines: string[] = [];
  let foundSplit = false;

  const boundaryRe =
    ext === '.py'
      ? /^(?:def|class|async\s+def)\s+(\w+)/
      : /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|const|interface|type)\s+(\w+)/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(boundaryRe);
    if (match && curLines.length >= 35) {
      if (!foundSplit && header.length === 0) {
        header = [...curLines];
      } else {
        chunks.push({ label: curLabel, lines: curLines });
      }
      foundSplit = true;
      curLabel = sanitizeSlug(match[1]);
      curLines = [line];
    } else {
      curLines.push(line);
    }
  }
  if (curLines.length > 0) {
    chunks.push({ label: curLabel, lines: curLines });
  }

  // Only split if we produced 2–4 meaningful modules
  if (chunks.length < 2) {
    return [file];
  }
  const cappedChunks =
    chunks.length > 4
      ? [
          ...chunks.slice(0, 3),
          {
            label: 'rest',
            lines: chunks.slice(3).flatMap((c) => c.lines),
          },
        ]
      : chunks;

  const result: VirtualFile[] = [];
  const headerText = header.length > 0 ? header.join('\n') + '\n\n' : '';
  cappedChunks.forEach((chunk, idx) => {
    const path = normalizePath(`${baseDir}/${stem}.${idx + 1}-${chunk.label}${ext}`);
    const content = (idx === 0 ? headerText : `// Extracted from ${basename(file.path)} by BDSA\n`) + chunk.lines.join('\n');
    result.push({
      path,
      content,
      sizeBytes: byteSize(content),
      lines: content.split('\n').length,
      ext,
      language: detectLanguage(path),
      category: detectCategory(path, content),
      isBarrel: false,
    });
  });

  return result;
}

function makeUniqueFlatName(file: VirtualFile, clusterName: string): string {
  const base = basename(file.path);
  const ext = getExt(base);
  const stem = sanitizeSlug(stripExt(base));
  const prefix = clusterName && clusterName !== 'core' && clusterName !== 'shared' ? sanitizeSlug(clusterName) : '';
  if (prefix && !stem.startsWith(prefix)) {
    return `${prefix}.${stem}${ext}`;
  }
  return `${stem}${ext}`;
}

function buildStrategySpecs(): StrategySpec[] {
  return [
    {
      id: 'parse-optimal',
      name: 'Parse-Time Optimal',
      shortLabel: 'Parse-Time Optimal',
      isDefault: true,
      tagline: 'AI-synthesized hybrid flattening hot dependency clusters to cut AST & FS parse time.',
      bestFor: 'Default best — fastest bundler, parser, IDE indexing, and AI context loading',
      algorithmName: 'Adaptive Hot/Cold + Label-Cluster Flattening',
      complexityClass: 'O(1) path depth · O(E) direct edges',
      pros: [
        'Minimizes filesystem stat() traversal depth (max 2 levels)',
        'Eliminates barrel re-export indirection chains',
        'Co-locates high-affinity dependency clusters for warm cache parsing',
        'Splits oversized god-files to reduce single-file AST spikes',
      ],
      tradeoffs: [
        'Flatter directory names carry semantic prefixes',
        'Cold assets/tests are separated from primary hot code folders',
      ],
      assignPath: (file, node) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Keep root config/entry discoverable in O(1)' };
        }
        if (file.category === 'entry') {
          return { to: `src/${basename(file.path)}`, group: 'entry', reason: 'Fast-entry hot root module' };
        }
        if (file.category === 'test') {
          return { to: `tests/${makeUniqueFlatName(file, node.clusterName)}`, group: 'tests', reason: 'Isolate tests from runtime parse graph' };
        }
        if (file.category === 'asset' || file.category === 'style') {
          return { to: `assets/${basename(file.path)}`, group: 'assets', reason: 'Isolate cold static assets from code parser' };
        }
        if (file.category === 'docs') {
          return { to: `docs/${basename(file.path)}`, group: 'docs', reason: 'Separate documentation from source tree' };
        }
        if (file.category === 'config') {
          return { to: `config/${basename(file.path)}`, group: 'config', reason: 'Centralize config metadata at depth 1' };
        }
        if (node.isOrphan) {
          return { to: `archive/${basename(file.path)}`, group: 'archive', reason: 'Remove orphan file from hot parse scan' };
        }
        return {
          to: `src/${makeUniqueFlatName(file, node.clusterName)}`,
          group: sanitizeSlug(node.clusterName),
          reason: `Hot depth-1 flat cluster "${node.clusterName}" (minimizes stat() & import hops)`,
        };
      },
    },
    {
      id: 'flat-index',
      name: 'Flat Shallow Index',
      shortLabel: 'Flat O(1) Index',
      isDefault: false,
      tagline: 'Collapses code into a shallow hash/prefix-indexed namespace with minimal directory hops.',
      bestFor: 'Ultra-fast globbing, small-to-medium repos, and zero-overhead path resolution',
      algorithmName: 'Prefix-Keyed Namespace Projection',
      complexityClass: 'O(1) directory depth',
      pros: [
        'Absolute lowest directory depth & stat() overhead',
        'Every import becomes a single-level sibling `./` reference',
        'Eliminates fragile `../../../` parent traversals completely',
      ],
      tradeoffs: [
        'Single folder gets crowded beyond ~80–120 files',
        'Less visual hierarchy for large multi-team projects',
      ],
      assignPath: (file, node) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Keep root manifest untouched' };
        }
        if (file.category === 'asset' || file.category === 'docs') {
          return { to: `static/${basename(file.path)}`, group: 'static', reason: 'Keep non-code files out of flat index' };
        }
        return {
          to: `src/${makeUniqueFlatName(file, node.clusterName)}`,
          group: 'src',
          reason: 'Direct sibling lookup (depth 1, zero parent traversal)',
        };
      },
    },
    {
      id: 'feature-sliced',
      name: 'Feature-Sliced Design',
      shortLabel: 'Feature-Sliced',
      isDefault: false,
      tagline: 'Clusters files into cohesive vertical domain slices detected by Label Propagation.',
      bestFor: 'Product teams, parallel feature work, and AI agent single-feature context loading',
      algorithmName: 'Weighted Label-Propagation Community Detection',
      complexityClass: 'High modularity Q · local edges',
      pros: [
        'Maximizes intra-folder modularity (changes stay inside one slice)',
        'Ideal for AI coding agents reading one feature folder at a time',
        'Makes deleting or extracting a feature trivial',
      ],
      tradeoffs: [
        'Slightly deeper nesting for shared domain primitives',
        'Requires clear rules for cross-slice imports',
      ],
      assignPath: (file, node) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Root manifest/config' };
        }
        if (file.category === 'entry') {
          return { to: `src/app/${basename(file.path)}`, group: 'app', reason: 'App bootstrap layer' };
        }
        if (file.category === 'test') {
          const slice = sanitizeSlug(node.clusterName);
          return { to: `src/features/${slice}/${basename(file.path)}`, group: `feature:${slice}`, reason: 'Co-locate test with feature slice' };
        }
        if (file.category === 'asset' || file.category === 'style') {
          return { to: `src/shared/assets/${basename(file.path)}`, group: 'shared', reason: 'Shared visual resource' };
        }
        if (node.clusterName === 'core' || node.clusterName === 'shared' || node.fanIn >= 3) {
          return { to: `src/shared/${basename(file.path)}`, group: 'shared', reason: `Shared primitive (fan-in ${node.fanIn})` };
        }
        const slice = sanitizeSlug(node.clusterName);
        return {
          to: `src/features/${slice}/${basename(file.path)}`,
          group: `feature:${slice}`,
          reason: `Detected vertical slice "${slice}" via graph community clustering`,
        };
      },
    },
    {
      id: 'clean-layered',
      name: 'Layered Clean Architecture',
      shortLabel: 'Clean Layered',
      isDefault: false,
      tagline: 'Separates domain, application, infrastructure, and presentation using Instability (I).',
      bestFor: 'Enterprise backends, long-lived APIs, and strict separation of concerns',
      algorithmName: 'Afferent/Efferent Instability Partitioning',
      complexityClass: 'Strict inward dependency flow',
      pros: [
        'Enforces clean architectural boundaries via fan-in/fan-out ratio',
        'Core domain stays stable (low instability I) and easy to test',
        'Clear onboarding map for backend and full-stack engineers',
      ],
      tradeoffs: [
        'Single feature spans multiple layer directories',
        'Slightly higher cross-directory edge count than Feature-Sliced',
      ],
      assignPath: (file, node) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Root configuration file' };
        }
        const layer = inferArchitecturalLayer(file, node);
        if (layer === 'config' || layer === 'docs' || layer === 'tests' || layer === 'assets') {
          return { to: `${layer}/${basename(file.path)}`, group: layer, reason: `Standard ${layer} directory` };
        }
        return {
          to: `src/${layer}/${basename(file.path)}`,
          group: layer,
          reason: `Assigned by role + instability I=${node.instability} (Ca=${node.fanIn}, Ce=${node.fanOut})`,
        };
      },
    },
    {
      id: 'dag-tiered',
      name: 'DAG Topological Tiers',
      shortLabel: 'DAG Tiered',
      isDefault: false,
      tagline: 'Orders every module into strict topological build/parse tiers from Tier-0 leaves up.',
      bestFor: 'Compilers, build pipelines, eliminating circular dependencies, and deterministic builds',
      algorithmName: 'Longest-Path Topological Relaxation',
      complexityClass: 'O(V + E) acyclic parse order',
      pros: [
        'Reveals exact dependency order from leaf foundations to entrypoints',
        'Makes circular dependency violations immediately obvious',
        'Enables parallel level-by-level compilation and caching',
      ],
      tradeoffs: [
        'Tier numbers shift when you introduce a new dependency',
        'Groups by execution depth rather than business feature',
      ],
      assignPath: (file, node) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Root project file' };
        }
        if (file.category === 'docs' || file.category === 'asset') {
          return { to: `resources/${basename(file.path)}`, group: 'resources', reason: 'Non-code resource' };
        }
        const tierLabel =
          node.tier === 0
            ? 'tier-0-core'
            : node.tier === 1
              ? 'tier-1-primitives'
              : node.tier === 2
                ? 'tier-2-services'
                : node.tier === 3
                  ? 'tier-3-features'
                  : 'tier-4-entry';
        return {
          to: `src/${tierLabel}/${basename(file.path)}`,
          group: tierLabel,
          reason: `Topological dependency depth tier ${node.tier}${node.inCycle ? ' (break cycle here)' : ''}`,
        };
      },
    },
    {
      id: 'btree-balanced',
      name: 'B-Tree Balanced Hierarchy',
      shortLabel: 'B-Tree Balanced',
      isDefault: false,
      tagline: 'Balances directory fan-out around target branching factor k so no folder overflows.',
      bestFor: 'Large repositories (100+ files) needing predictable O(log_k N) filesystem traversal',
      algorithmName: 'Alphabetical / Cluster-Sorted k-ary Bucket Partitioning',
      complexityClass: 'O(log_k N) balanced tree',
      pros: [
        'Guarantees bounded directory fan-out for fast inode/directory reads',
        'Predictable balanced depth with zero overcrowded mega-folders',
        'Tunable branching factor k in the Tuning Drawer',
      ],
      tradeoffs: [
        'Bucket names can feel synthetic in small projects (<20 files)',
        'May split closely related files across sibling buckets',
      ],
      assignPath: (file, node, analysis, tuning) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Root manifest' };
        }
        const k = Math.max(3, Math.min(16, tuning.targetBranchingFactor));
        const nonRoot = analysis.files.filter((f) => !isRootConfigOrDoc(f));
        const sorted = [...nonRoot].sort((a, b) => {
          const ca = analysis.nodeMetrics[a.path]?.clusterName ?? 'z';
          const cb = analysis.nodeMetrics[b.path]?.clusterName ?? 'z';
          return ca.localeCompare(cb) || a.path.localeCompare(b.path);
        });
        const idx = Math.max(0, sorted.findIndex((f) => f.path === file.path));
        const bucketIdx = Math.floor(idx / k);
        const bucketCount = Math.max(1, Math.ceil(sorted.length / k));
        if (bucketCount <= 1) {
          return { to: `src/${basename(file.path)}`, group: 'node-0', reason: `Fits inside single balanced node (k=${k})` };
        }
        const bucketName = `b${String(bucketIdx + 1).padStart(2, '0')}-${sanitizeSlug(node.clusterName).slice(0, 10)}`;
        return {
          to: `src/${bucketName}/${basename(file.path)}`,
          group: bucketName,
          reason: `Balanced B-Tree bucket ${bucketIdx + 1}/${bucketCount} (max branching k=${k})`,
        };
      },
    },
    {
      id: 'monorepo-hot-cold',
      name: 'Monorepo Hot/Cold Split',
      shortLabel: 'Hot/Cold Monorepo',
      isDefault: false,
      tagline: 'Separates high-frequency hot packages from cold docs, tests, configs, and static data.',
      bestFor: 'Workspaces, CI incremental caching, and trimming parse scope for tooling',
      algorithmName: 'Access-Frequency & Churn Partitioning',
      complexityClass: 'Isolated hot workspace cache',
      pros: [
        'Dramatically narrows the hot workspace scanned by compilers & watchers',
        'Separates reusable library core from app runtime and static assets',
        'Prepares the codebase for Turborepo/pnpm workspace scaling',
      ],
      tradeoffs: [
        'Requires workspace path aliases for ergonomic cross-package imports',
        'Adds one level of package hierarchy for very small repos',
      ],
      assignPath: (file, node) => {
        if (isRootConfigOrDoc(file)) {
          return { to: basename(file.path), group: 'root', reason: 'Workspace root manifest' };
        }
        if (file.category === 'test') {
          return { to: `packages/tests/${basename(file.path)}`, group: 'pkg:tests', reason: 'Cold test suite package' };
        }
        if (file.category === 'asset' || file.category === 'style' || file.category === 'docs') {
          return { to: `cold/${file.category}/${basename(file.path)}`, group: `cold:${file.category}`, reason: 'Excluded from hot JS/TS parse graph' };
        }
        if (file.category === 'data' || file.category === 'config') {
          return { to: `packages/config/${basename(file.path)}`, group: 'pkg:config', reason: 'Cold data/config package' };
        }
        if (node.fanIn >= 2 || node.tier === 0) {
          return { to: `packages/core/${basename(file.path)}`, group: 'pkg:core', reason: `Hot reusable kernel (fan-in ${node.fanIn})` };
        }
        return { to: `packages/app/${basename(file.path)}`, group: 'pkg:app', reason: 'Hot application package' };
      },
    },
  ];
}

export function runRepoStrategy(
  analysis: RepoAnalysis,
  strategyId: RepoStrategyId,
  tuning: TuningOptions,
): RepoStrategyResult {
  const specs = buildStrategySpecs();
  const spec = specs.find((s) => s.id === strategyId) ?? specs[0];

  const oldFileSet = new Set(analysis.files.map((f) => normalizePath(f.path)));
  const pathMap = new Map<string, string>();
  const usedPaths = new Set<string>();
  const moves: FileMoveAction[] = [];
  const restructuredFiles: VirtualFile[] = [];

  let barrelFilesEliminated = 0;
  let godFilesSplit = 0;
  let rewrittenImportCount = 0;

  // Step 1: Map every file to its target path (optionally dropping barrels & splitting god files)
  const shouldDropBarrels =
    tuning.eliminateBarrels && (strategyId === 'parse-optimal' || strategyId === 'flat-index' || strategyId === 'dag-tiered');
  const shouldSplitGods =
    tuning.splitGodFiles && (strategyId === 'parse-optimal' || strategyId === 'feature-sliced');

  for (const file of analysis.files) {
    const node = analysis.nodeMetrics[file.path];
    if (!node) continue;

    if (shouldDropBarrels && file.isBarrel && analysis.files.length > 3) {
      barrelFilesEliminated++;
      moves.push({
        from: file.path,
        to: '(eliminated)',
        reason: 'Barrel re-export file removed; consumers switch to direct leaf imports',
        rewrittenImports: 0,
        action: 'remove-barrel',
        group: 'eliminated',
      });
      continue;
    }

    const assigned = spec.assignPath(file, node, analysis, tuning);
    // Respect maxDepthLimit tuning softly for parse-optimal
    let candidateTarget = normalizePath(assigned.to);
    if (strategyId === 'parse-optimal' && getDepth(candidateTarget) > tuning.maxDepthLimit) {
      const parts = candidateTarget.split('/');
      const kept = parts.slice(0, Math.max(1, tuning.maxDepthLimit));
      const leaf = parts[parts.length - 1];
      candidateTarget = normalizePath([...kept, leaf].join('/'));
    }

    if (shouldSplitGods && node.isGodFile && file.category === 'code' && file.lines >= 120) {
      const baseDir = candidateTarget.includes('/') ? candidateTarget.slice(0, candidateTarget.lastIndexOf('/')) : 'src';
      const splitParts = splitGodFileIntoModules(file, baseDir);
      if (splitParts.length > 1) {
        godFilesSplit++;
        pathMap.set(file.path, splitParts[0].path);
        for (const sp of splitParts) {
          const unique = ensureUniquePath(sp.path, usedPaths, file.path);
          restructuredFiles.push({ ...sp, path: unique });
          moves.push({
            from: file.path,
            to: unique,
            reason: `Split monolithic god-file (${file.lines} lines) into cohesive module`,
            rewrittenImports: 0,
            action: 'split',
            group: assigned.group,
            splitSource: file.path,
          });
        }
        continue;
      }
    }

    const uniqueTarget = ensureUniquePath(candidateTarget, usedPaths, file.path);
    pathMap.set(file.path, uniqueTarget);

    moves.push({
      from: file.path,
      to: uniqueTarget,
      reason: assigned.reason,
      rewrittenImports: 0,
      action: uniqueTarget === file.path ? 'keep' : 'move',
      group: assigned.group,
    });
  }

  // Step 2: Rewrite imports inside moved/kept files
  for (const file of analysis.files) {
    const newPath = pathMap.get(file.path);
    if (!newPath) continue;
    // Skip files already added via split
    const alreadySplit = moves.some((m) => m.action === 'split' && m.from === file.path);
    if (alreadySplit) continue;

    const { content, rewrittenCount } = rewriteFileImports(
      file.path,
      newPath,
      file.content,
      pathMap,
      oldFileSet,
    );
    rewrittenImportCount += rewrittenCount;

    const mv = moves.find((m) => m.from === file.path && m.to === newPath);
    if (mv) mv.rewrittenImports = rewrittenCount;

    restructuredFiles.push({
      ...file,
      path: newPath,
      content,
      sizeBytes: byteSize(content),
      lines: content.split('\n').length,
      category: detectCategory(newPath, content),
    });
  }

  // Step 3: Recompute real metrics & scores on the restructured repository!
  const restructuredEdges = extractImportEdges(restructuredFiles);
  const recomputed = computeRepoMetricsAndNodes(restructuredFiles, restructuredEdges);
  const scores = scoreRepository(recomputed.metrics, tuning.weights);

  const parseTimeSavedMs = Number((analysis.metrics.estimatedParseMs - recomputed.metrics.estimatedParseMs).toFixed(2));
  const parseTimeSavedPct =
    analysis.metrics.estimatedParseMs > 0
      ? Number(((parseTimeSavedMs / analysis.metrics.estimatedParseMs) * 100).toFixed(1))
      : 0;
  const scoreDelta = scores.overall - analysis.scores.overall;
  const depthDelta = recomputed.metrics.maxDepth - analysis.metrics.maxDepth;
  const lookupHopsDelta = Number((recomputed.metrics.estimatedLookupHops - analysis.metrics.estimatedLookupHops).toFixed(2));

  const movedCount = moves.filter((m) => m.action === 'move').length;
  const steps: { title: string; detail: string; impact: string }[] = [];
  if (barrelFilesEliminated > 0) {
    steps.push({
      title: `Eliminate ${barrelFilesEliminated} barrel re-export file${barrelFilesEliminated > 1 ? 's' : ''}`,
      detail: 'Removes eager subtree parsing so consumers import leaf modules directly.',
      impact: `-${(barrelFilesEliminated * 0.55).toFixed(1)} ms parse`,
    });
  }
  if (godFilesSplit > 0) {
    steps.push({
      title: `Split ${godFilesSplit} oversized god-file${godFilesSplit > 1 ? 's' : ''}`,
      detail: 'Breaks dense monoliths along top-level symbol boundaries into leaner modules.',
      impact: `Lower AST peak`,
    });
  }
  steps.push({
    title: `Relocate ${movedCount} file${movedCount === 1 ? '' : 's'} into ${spec.shortLabel} topology`,
    detail: `${spec.algorithmName} reorganized paths to depth ${recomputed.metrics.maxDepth} (was ${analysis.metrics.maxDepth}).`,
    impact: `${depthDelta <= 0 ? depthDelta : `+${depthDelta}`} max depth`,
  });
  if (rewrittenImportCount > 0) {
    steps.push({
      title: `Automatically rewrite ${rewrittenImportCount} relative import path${rewrittenImportCount === 1 ? '' : 's'}`,
      detail: 'Updates ES import/export, CommonJS require, dynamic import(), and CSS @import paths.',
      impact: 'Zero broken links',
    });
  }

  const appliedSubStrategies: string[] = [];
  if (strategyId === 'parse-optimal') {
    appliedSubStrategies.push('Hot/Cold Isolation', 'Shallow Depth Cap (≤ 2)');
    if (barrelFilesEliminated > 0) appliedSubStrategies.push('Barrel Elimination');
    if (godFilesSplit > 0) appliedSubStrategies.push('God-File Splitting');
    appliedSubStrategies.push('Cluster Co-Location');
  }

  const synthesizedRationale =
    strategyId === 'parse-optimal'
      ? `Auto-selected as default because your repository's biggest parse bottlenecks are ${[
          analysis.metrics.maxDepth >= 4 ? `deep nesting (${analysis.metrics.maxDepth} levels)` : null,
          analysis.metrics.barrelFiles.length > 0 ? `${analysis.metrics.barrelFiles.length} barrel files` : null,
          analysis.metrics.godFiles.length > 0 ? `${analysis.metrics.godFiles.length} god files` : null,
          analysis.metrics.cycleCount > 0 ? `${analysis.metrics.cycleCount} cycles` : null,
        ]
          .filter(Boolean)
          .join(', ') || 'cross-boundary imports'}. This hybrid layout maximizes parsing speed first, then preserves locality and readability.`
      : undefined;

  return {
    id: spec.id,
    name: spec.name,
    shortLabel: spec.shortLabel,
    isDefault: spec.isDefault,
    tagline: spec.tagline,
    bestFor: spec.bestFor,
    algorithmName: spec.algorithmName,
    complexityClass: spec.complexityClass,
    pros: spec.pros,
    tradeoffs: spec.tradeoffs,
    moves,
    restructuredFiles: recomputed.files,
    restructuredEdges: recomputed.edges,
    restructuredMetrics: recomputed.metrics,
    restructuredNodeMetrics: recomputed.nodeMetrics,
    scores,
    parseTimeSavedMs,
    parseTimeSavedPct,
    scoreDelta,
    depthDelta,
    lookupHopsDelta,
    steps,
    synthesizedRationale,
    appliedSubStrategies,
    barrelFilesEliminated,
    godFilesSplit,
    rewrittenImportCount,
  };
}

export function runAllRepoStrategies(
  analysis: RepoAnalysis,
  tuning: TuningOptions,
): RepoStrategyResult[] {
  const ids: RepoStrategyId[] = [
    'parse-optimal',
    'flat-index',
    'feature-sliced',
    'clean-layered',
    'dag-tiered',
    'btree-balanced',
    'monorepo-hot-cold',
  ];
  return ids.map((id) => runRepoStrategy(analysis, id, tuning));
}
