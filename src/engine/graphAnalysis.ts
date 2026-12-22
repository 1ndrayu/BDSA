import type { ImportEdge } from './types';
import { basename, dirname, stripExt } from './utils';

/**
 * Tarjan's Strongly Connected Components (SCC) algorithm.
 * Returns all real circular dependency cycles (SCCs of size >= 2).
 */
export function findDependencyCycles(nodes: string[], edges: ImportEdge[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n, []);
  for (const e of edges) {
    if (adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from)!.push(e.to);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];

  function strongConnect(v: string) {
    indices.set(v, index);
    lowlinks.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlinks.set(v, Math.min(lowlinks.get(v)!, lowlinks.get(w)!));
      } else if (onStack.has(w)) {
        lowlinks.set(v, Math.min(lowlinks.get(v)!, indices.get(w)!));
      }
    }

    if (lowlinks.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) {
        cycles.push(scc.sort());
      }
    }
  }

  for (const n of nodes) {
    if (!indices.has(n)) strongConnect(n);
  }
  return cycles;
}

/**
 * Computes topological dependency tiers (DAG order):
 * Tier 0 = leaf / foundation files (no internal dependencies)
 * Higher tier = depends on lower tiers (entry / orchestration files).
 * Safely handles cycles by breaking SCC back-edges via iteration limit.
 */
export function computeTopologicalTiers(nodes: string[], edges: ImportEdge[]): Map<string, number> {
  const deps = new Map<string, Set<string>>();
  for (const n of nodes) deps.set(n, new Set());
  for (const e of edges) {
    if (deps.has(e.from) && deps.has(e.to) && e.from !== e.to) {
      deps.get(e.from)!.add(e.to);
    }
  }

  const tier = new Map<string, number>();
  for (const n of nodes) tier.set(n, 0);

  // Relax longest path up to nodes.length iterations (bounded for cycles)
  const maxIter = Math.min(nodes.length + 1, 16);
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (const n of nodes) {
      const myDeps = deps.get(n)!;
      if (myDeps.size === 0) continue;
      let maxDep = 0;
      for (const d of myDeps) {
        maxDep = Math.max(maxDep, tier.get(d) ?? 0);
      }
      const next = Math.min(maxDep + 1, 5);
      if (next > (tier.get(n) ?? 0)) {
        tier.set(n, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  return tier;
}

const DOMAIN_STOPWORDS = new Set([
  'src', 'app', 'lib', 'pkg', 'packages', 'modules', 'components', 'component',
  'utils', 'util', 'helpers', 'helper', 'common', 'shared', 'core', 'internal',
  'index', 'main', 'types', 'type', 'interfaces', 'models', 'model', 'services',
  'service', 'controllers', 'controller', 'handlers', 'handler', 'hooks', 'hook',
  'store', 'state', 'api', 'routes', 'route', 'pages', 'views', 'features',
  'data', 'config', 'constants', 'styles', 'assets', 'tests', 'test', 'spec',
  'v1', 'v2', 'old', 'new', 'temp', 'misc', 'stuff', 'files', 'code', 'base',
]);

function extractDomainToken(path: string): string {
  const parts = path.split('/').map((p) => stripExt(p).toLowerCase());
  // Try filename stem split on camelCase / snake / kebab
  const fileTokens = stripExt(basename(path))
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !DOMAIN_STOPWORDS.has(t));

  if (fileTokens.length > 0) return fileTokens[0];

  // Fall back to parent folder name if meaningful
  for (let i = parts.length - 2; i >= 0; i--) {
    const segs = parts[i].split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !DOMAIN_STOPWORDS.has(t));
    if (segs.length > 0) return segs[0];
  }
  return 'core';
}

/**
 * Community detection via weighted Label Propagation on the undirected dependency graph
 * seeded with semantic domain tokens extracted from file paths & names.
 * Produces real cohesive vertical-slice clusters!
 */
export function detectFeatureClusters(
  nodes: string[],
  edges: ImportEdge[],
): { clusterId: Map<string, number>; clusterName: Map<string, string> } {
  const adj = new Map<string, Map<string, number>>();
  for (const n of nodes) adj.set(n, new Map());

  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to) || e.from === e.to) continue;
    adj.get(e.from)!.set(e.to, (adj.get(e.from)!.get(e.to) ?? 0) + 2);
    adj.get(e.to)!.set(e.from, (adj.get(e.to)!.get(e.from) ?? 0) + 2);
  }

  // Seed labels from semantic domain tokens
  const labels = new Map<string, string>();
  for (const n of nodes) {
    labels.set(n, extractDomainToken(n));
  }

  // Run synchronous-stabilized label propagation iterations
  for (let iter = 0; iter < 6; iter++) {
    let changed = 0;
    const sortedNodes = [...nodes].sort();
    for (const n of sortedNodes) {
      const neighbors = adj.get(n)!;
      if (neighbors.size === 0) continue;

      const scores = new Map<string, number>();
      // Mild self-affinity prevents collapsing unrelated files into a giant blob
      const selfLabel = labels.get(n)!;
      scores.set(selfLabel, (scores.get(selfLabel) ?? 0) + (selfLabel === 'core' ? 0.5 : 1.8));

      for (const [nb, w] of neighbors.entries()) {
        const nbLabel = labels.get(nb)!;
        const boost = nbLabel === 'core' ? 0.4 : 1;
        scores.set(nbLabel, (scores.get(nbLabel) ?? 0) + w * boost);
      }

      let bestLabel = selfLabel;
      let bestScore = -1;
      for (const [lbl, sc] of scores.entries()) {
        if (sc > bestScore || (sc === bestScore && lbl < bestLabel)) {
          bestScore = sc;
          bestLabel = lbl;
        }
      }
      if (bestLabel !== selfLabel) {
        labels.set(n, bestLabel);
        changed++;
      }
    }
    if (changed === 0) break;
  }

  // Collapse tiny singleton clusters (< 2 files) that share a neighbor label or group into 'shared'
  const counts = new Map<string, number>();
  for (const lbl of labels.values()) counts.set(lbl, (counts.get(lbl) ?? 0) + 1);

  const uniqueNames = [...new Set(labels.values())].sort();
  const idLookup = new Map<string, number>();
  uniqueNames.forEach((name, idx) => idLookup.set(name, idx));

  const clusterId = new Map<string, number>();
  const clusterName = new Map<string, string>();
  for (const n of nodes) {
    const lbl = labels.get(n)!;
    const finalName = (counts.get(lbl) ?? 0) <= 1 && adj.get(n)!.size === 0 ? 'shared' : lbl;
    clusterName.set(n, finalName);
    if (!idLookup.has(finalName)) idLookup.set(finalName, idLookup.size);
    clusterId.set(n, idLookup.get(finalName)!);
  }

  return { clusterId, clusterName };
}

/**
 * Computes directory modularity Q (approximation comparing intra-directory vs random edges).
 * Range normalized to [0, 1] for intuitive scoring.
 */
export function computeDirectoryModularity(nodes: string[], edges: ImportEdge[]): {
  modularity: number;
  crossBoundaryEdges: number;
} {
  if (edges.length === 0) return { modularity: 1, crossBoundaryEdges: 0 };

  const nodeGroup = new Map<string, string>();
  for (const n of nodes) {
    const parts = dirname(n).split('/').filter(Boolean);
    // Use first meaningful folder (or second if top is src/lib)
    let group = parts[0] ?? 'root';
    if ((group === 'src' || group === 'lib' || group === 'app') && parts[1]) {
      group = `${group}/${parts[1]}`;
    }
    nodeGroup.set(n, group);
  }

  const m = edges.length;
  const degree = new Map<string, number>();
  const groupVol = new Map<string, number>();
  let intra = 0;
  let cross = 0;

  for (const e of edges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
    const gf = nodeGroup.get(e.from) ?? 'root';
    const gt = nodeGroup.get(e.to) ?? 'root';
    if (gf === gt) intra++;
    else cross++;
  }

  for (const [n, d] of degree.entries()) {
    const g = nodeGroup.get(n) ?? 'root';
    groupVol.set(g, (groupVol.get(g) ?? 0) + d);
  }

  let expectedIntra = 0;
  for (const vol of groupVol.values()) {
    expectedIntra += Math.pow(vol / (2 * m), 2);
  }
  const rawQ = intra / m - expectedIntra;
  // Normalize Newman Q (~ -0.5..0.75) into 0..1
  const normalized = Math.max(0, Math.min(1, (rawQ + 0.35) / 1.05));
  return {
    modularity: Number(normalized.toFixed(3)),
    crossBoundaryEdges: cross,
  };
}
