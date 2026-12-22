import type { FileCategory, ScoreBreakdown, ScoringWeights } from './types';

export const DEFAULT_WEIGHTS: ScoringWeights = {
  parsingEfficiency: 0.34, // Default highest weight — primary user objective!
  lookupLatency: 0.18,
  cohesionCoupling: 0.16,
  memoryEntropy: 0.12,
  maintainability: 0.11,
  aiReadiness: 0.09,
};

export const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#38BDF8',
  TSX: '#60A5FA',
  JavaScript: '#FACC15',
  JSX: '#FDE047',
  Python: '#34D399',
  JSON: '#A78BFA',
  CSV: '#F472B6',
  CSS: '#818CF8',
  HTML: '#FB923C',
  Markdown: '#94A3B8',
  YAML: '#2DD4BF',
  SQL: '#38BDF8',
  XML: '#FBBF24',
  Go: '#22D3EE',
  Rust: '#FB7185',
  Java: '#F97316',
  Text: '#64748B',
};

export function normalizePath(raw: string): string {
  const unified = raw.replace(/\\/g, '/').replace(/^\.\//, '');
  const parts = unified.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

export function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

export function basename(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

export function stripExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx <= 0 ? filename : filename.slice(0, idx);
}

export function getExt(path: string): string {
  const base = basename(path);
  const idx = base.lastIndexOf('.');
  return idx <= 0 ? '' : base.slice(idx).toLowerCase();
}

export function getDepth(path: string): number {
  const norm = normalizePath(path);
  if (!norm) return 0;
  return norm.split('/').length - 1;
}

export function relativePath(fromFile: string, toFile: string): string {
  const fromParts = dirname(normalizePath(fromFile)).split('/').filter(Boolean);
  const toParts = normalizePath(toFile).split('/').filter(Boolean);
  let i = 0;
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) {
    i++;
  }
  const ups = new Array(fromParts.length - i).fill('..');
  const rest = toParts.slice(i);
  const joined = [...ups, ...rest].join('/');
  return joined.startsWith('.') ? joined : `./${joined}`;
}

export function detectLanguage(path: string): string {
  const ext = getExt(path);
  switch (ext) {
    case '.ts':
    case '.mts':
    case '.cts':
      return 'TypeScript';
    case '.tsx':
      return 'TSX';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'JavaScript';
    case '.jsx':
      return 'JSX';
    case '.py':
      return 'Python';
    case '.json':
    case '.jsonc':
      return 'JSON';
    case '.csv':
    case '.tsv':
      return 'CSV';
    case '.css':
    case '.scss':
    case '.sass':
    case '.less':
      return 'CSS';
    case '.html':
    case '.htm':
      return 'HTML';
    case '.md':
    case '.mdx':
      return 'Markdown';
    case '.yml':
    case '.yaml':
      return 'YAML';
    case '.sql':
      return 'SQL';
    case '.xml':
    case '.svg':
      return 'XML';
    case '.go':
      return 'Go';
    case '.rs':
      return 'Rust';
    case '.java':
      return 'Java';
    default:
      return 'Text';
  }
}

export function detectCategory(path: string, content: string): FileCategory {
  const norm = normalizePath(path).toLowerCase();
  const base = basename(norm);
  const ext = getExt(norm);

  if (/(\.test\.|\.spec\.|__tests__|\/tests?\/)/.test(norm)) return 'test';
  if (
    /^(main|index|app|server|cli|__main__)\.(ts|tsx|js|jsx|py|go|rs)$/.test(base) &&
    getDepth(norm) <= 1
  ) {
    if (!isBarrelFile(path, content)) return 'entry';
  }
  if (
    /(package\.json|tsconfig|vite\.config|webpack|eslint|prettier|pyproject\.toml|requirements\.txt|dockerfile|\.env|cargo\.toml|go\.mod|\.yml|\.yaml|\.toml)$/.test(
      base,
    )
  ) {
    return 'config';
  }
  if (['.md', '.mdx', '.rst', '.txt'].includes(ext) && /readme|license|changelog|doc|guide/.test(norm)) {
    return 'docs';
  }
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.svg', '.mp4', '.pdf'].includes(ext)) {
    return 'asset';
  }
  if (['.json', '.csv', '.tsv', '.sql', '.xml'].includes(ext)) return 'data';
  if (['.css', '.scss', '.sass', '.less'].includes(ext)) return 'style';
  if (['.html', '.htm'].includes(ext)) return 'markup';
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java'].includes(ext)) {
    return 'code';
  }
  if (['.md', '.mdx', '.txt'].includes(ext)) return 'docs';
  return 'other';
}

export function isBarrelFile(path: string, content: string): boolean {
  const base = basename(path).toLowerCase();
  if (!/^(index|__init__)\.(ts|tsx|js|jsx|mjs|py)$/.test(base)) return false;
  const nonEmptyLines = content
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//') && !l.startsWith('/*') && !l.startsWith('*') && !l.startsWith('#'));
  if (nonEmptyLines.length === 0) return true;
  const reExportLines = nonEmptyLines.filter((l) =>
    /^(export\s+(\*|\{[^}]*\})\s+from\s+|from\s+[\w.]+\s+import\s+|module\.exports\s*=)/.test(l),
  );
  return reExportLines.length / nonEmptyLines.length >= 0.6;
}

/**
 * Shannon entropy in bits per character (0..8)
 * High redundancy => lower entropy; dense/minified code => higher entropy.
 */
export function shannonEntropy(text: string): number {
  if (!text) return 0;
  const sample = text.length > 16000 ? text.slice(0, 16000) : text;
  const freq = new Map<string, number>();
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = sample.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

export function byteSize(str: string): number {
  return new TextEncoder().encode(str).length;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.round(text.length / 3.8));
}

export function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}

export function gradeFromScore(score: number): string {
  if (score >= 93) return 'A+';
  if (score >= 86) return 'A';
  if (score >= 80) return 'A-';
  if (score >= 74) return 'B+';
  if (score >= 68) return 'B';
  if (score >= 62) return 'B-';
  if (score >= 55) return 'C+';
  if (score >= 48) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

export function computeOverallScore(
  sub: Omit<ScoreBreakdown, 'overall' | 'grade'>,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
): ScoreBreakdown {
  const totalWeight =
    weights.parsingEfficiency +
    weights.lookupLatency +
    weights.cohesionCoupling +
    weights.memoryEntropy +
    weights.maintainability +
    weights.aiReadiness || 1;
  const overall = Math.round(
    clamp(
      (sub.parsingEfficiency * weights.parsingEfficiency +
        sub.lookupLatency * weights.lookupLatency +
        sub.cohesionCoupling * weights.cohesionCoupling +
        sub.memoryEntropy * weights.memoryEntropy +
        sub.maintainability * weights.maintainability +
        sub.aiReadiness * weights.aiReadiness) /
        totalWeight,
    ),
  );
  return {
    overall,
    grade: gradeFromScore(overall),
    parsingEfficiency: Math.round(clamp(sub.parsingEfficiency)),
    lookupLatency: Math.round(clamp(sub.lookupLatency)),
    cohesionCoupling: Math.round(clamp(sub.cohesionCoupling)),
    memoryEntropy: Math.round(clamp(sub.memoryEntropy)),
    maintainability: Math.round(clamp(sub.maintainability)),
    aiReadiness: Math.round(clamp(sub.aiReadiness)),
  };
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function stringSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMs(ms: number): string {
  if (ms < 0.01) return `${(ms * 1000).toFixed(1)} µs`;
  if (ms < 1) return `${ms.toFixed(3)} ms`;
  if (ms < 100) return `${ms.toFixed(2)} ms`;
  return `${ms.toFixed(1)} ms`;
}

export function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'module';
}

export function shortHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 4);
}
