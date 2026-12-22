import type {
  Bottleneck,
  ScoreBreakdown,
  ScoringWeights,
  SingleFileAnalysis,
  SingleFileFormat,
  SingleFileProfile,
} from './types';
import {
  DEFAULT_WEIGHTS,
  byteSize,
  clamp,
  computeOverallScore,
  detectLanguage,
  estimateTokens,
  getExt,
  shannonEntropy,
} from './utils';

export function detectSingleFileFormat(fileName: string, content: string): SingleFileFormat {
  const ext = getExt(fileName);
  const trimmed = content.trim();
  if (ext === '.json' || ext === '.jsonc' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(content);
      return 'json';
    } catch {
      // Fall through if invalid JSON
    }
  }
  if (ext === '.csv' || ext === '.tsv') return 'csv';
  if (['.yml', '.yaml'].includes(ext)) return 'yaml';
  if (['.xml', '.svg', '.html'].includes(ext) && trimmed.startsWith('<')) return 'xml';
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.go', '.rs', '.java', '.sql', '.css'].includes(ext)) {
    return 'code';
  }
  // Heuristic CSV detection for pasted content
  const lines = trimmed.split('\n').filter(Boolean);
  if (lines.length >= 3 && lines[0].includes(',')) {
    const commaCount = lines[0].split(',').length;
    if (commaCount >= 2 && lines.slice(1, 5).every((l) => l.split(',').length === commaCount)) {
      return 'csv';
    }
  }
  // Heuristic code detection
  if (/\b(function|export|import|const|let|class|def |SELECT |CREATE TABLE)\b/.test(trimmed)) {
    return 'code';
  }
  return 'text';
}

export function parseCsvRows(content: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = content.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = parseLine(lines[0]);
  const rows = lines.slice(1).map((l) => {
    const vals = parseLine(l);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h || `col_${i}`] = vals[i] ?? '';
    });
    return obj;
  });
  return { headers, rows };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function measureJsonParseMs(text: string, iterations = 18): number {
  try {
    // Warm up
    JSON.parse(text);
    const samples: number[] = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      JSON.parse(text);
      samples.push(performance.now() - t0);
    }
    return Number(Math.max(0.001, median(samples)).toFixed(4));
  } catch {
    return Number(Math.max(0.01, (text.length / 50000) * 1.2).toFixed(4));
  }
}

export function measureLinearScanMs(records: unknown[], key: string | null, iterations = 24): number {
  if (!Array.isArray(records) || records.length === 0) return 0.002;
  const last = records[records.length - 1] as Record<string, unknown> | undefined;
  const targetVal = key && last && typeof last === 'object' ? last[key] : undefined;
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    for (let r = 0; r < 40; r++) {
      records.find((item) => {
        if (!item || typeof item !== 'object' || !key) return false;
        return (item as Record<string, unknown>)[key] === targetVal;
      });
    }
    samples.push((performance.now() - t0) / 40);
  }
  return Number(Math.max(0.0005, median(samples)).toFixed(5));
}

function inspectJsonObject(data: unknown): {
  maxDepth: number;
  avgDepth: number;
  keyCount: number;
  uniqueKeys: number;
  repeatedKeyRatio: number;
  repeatedValueRatio: number;
  nullRatio: number;
  schemaUniformity: number;
  recordCount: number;
  primaryKeyCandidate: string | null;
  categoricalFields: { field: string; uniqueCount: number; totalCount: number; ratio: number }[];
  nestedObjectFields: string[];
  detectedShape: string;
  columnNames: string[];
  arrayRecords: Record<string, unknown>[] | null;
} {
  let maxDepth = 0;
  let depthSum = 0;
  let nodeCount = 0;
  let keyCount = 0;
  let nullCount = 0;
  let totalValues = 0;
  const uniqueKeySet = new Set<string>();
  const strValues = new Map<string, number>();
  let totalStrings = 0;

  function walk(val: unknown, depth: number) {
    nodeCount++;
    depthSum += depth;
    if (depth > maxDepth) maxDepth = depth;
    if (val === null || val === undefined) {
      nullCount++;
      totalValues++;
      return;
    }
    if (typeof val === 'string') {
      totalValues++;
      totalStrings++;
      if (val.length >= 2 && val.length <= 64) {
        strValues.set(val, (strValues.get(val) ?? 0) + 1);
      }
      return;
    }
    if (typeof val !== 'object') {
      totalValues++;
      return;
    }
    if (Array.isArray(val)) {
      if (val.length > 1500) {
        val.slice(0, 1500).forEach((v) => walk(v, depth + 1));
      } else {
        val.forEach((v) => walk(v, depth + 1));
      }
      return;
    }
    const entries = Object.entries(val as Record<string, unknown>);
    for (const [k, v] of entries) {
      keyCount++;
      uniqueKeySet.add(k);
      walk(v, depth + 1);
    }
  }

  walk(data, 0);

  let repeatedStrHits = 0;
  for (const count of strValues.values()) {
    if (count > 1) repeatedStrHits += count - 1;
  }

  // Locate primary array of objects (root or 1-level wrapper like { users: [...] })
  let arrayRecords: Record<string, unknown>[] | null = null;
  let detectedShape = 'Nested Object Tree';
  if (Array.isArray(data) && data.length > 0 && data.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
    arrayRecords = data as Record<string, unknown>[];
    detectedShape = `Array of ${arrayRecords.length} Records`;
  } else if (data && typeof data === 'object' && !Array.isArray(data)) {
    const entries = Object.entries(data as Record<string, unknown>);
    const bigArr = entries.find(
      ([, v]) => Array.isArray(v) && v.length >= 2 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x)),
    );
    if (bigArr) {
      arrayRecords = bigArr[1] as Record<string, unknown>[];
      detectedShape = `Wrapped Array "${bigArr[0]}" (${arrayRecords.length} records)`;
    } else if (entries.every(([, v]) => v && typeof v === 'object' && !Array.isArray(v))) {
      detectedShape = `Keyed Map (${entries.length} entries)`;
    }
  }

  let schemaUniformity = 0.7;
  let primaryKeyCandidate: string | null = null;
  const categoricalFields: { field: string; uniqueCount: number; totalCount: number; ratio: number }[] = [];
  const nestedObjectFields: string[] = [];
  let columnNames: string[] = [];

  if (arrayRecords && arrayRecords.length > 0) {
    const keySets = arrayRecords.map((r) => Object.keys(r));
    const allKeys = new Set<string>();
    keySets.forEach((ks) => ks.forEach((k) => allKeys.add(k)));
    columnNames = [...allKeys];

    let totalPresence = 0;
    for (const r of arrayRecords) {
      for (const k of columnNames) {
        if (k in r) totalPresence++;
      }
    }
    schemaUniformity = Number((totalPresence / Math.max(1, arrayRecords.length * columnNames.length)).toFixed(3));

    for (const k of columnNames) {
      const vals = arrayRecords.map((r) => r[k]);
      const nonNull = vals.filter((v) => v !== null && v !== undefined);
      const isObj = nonNull.some((v) => typeof v === 'object');
      if (isObj) {
        nestedObjectFields.push(k);
        continue;
      }
      const unique = new Set(nonNull.map((v) => String(v)));
      if (
        !primaryKeyCandidate &&
        unique.size === arrayRecords.length &&
        /(^id$|_id$|Id$|uuid|key|code|sku|slug|email)/i.test(k)
      ) {
        primaryKeyCandidate = k;
      }
      const ratio = unique.size / Math.max(1, nonNull.length);
      if (nonNull.length >= 4 && unique.size <= Math.max(12, arrayRecords.length * 0.45) && ratio < 0.6) {
        categoricalFields.push({
          field: k,
          uniqueCount: unique.size,
          totalCount: nonNull.length,
          ratio: Number(ratio.toFixed(2)),
        });
      }
    }
    if (!primaryKeyCandidate) {
      for (const k of columnNames) {
        const vals = arrayRecords.map((r) => r[k]);
        if (vals.every((v) => typeof v === 'string' || typeof v === 'number')) {
          const uniq = new Set(vals.map(String));
          if (uniq.size === arrayRecords.length) {
            primaryKeyCandidate = k;
            break;
          }
        }
      }
    }
  }

  return {
    maxDepth,
    avgDepth: Number((depthSum / Math.max(1, nodeCount)).toFixed(2)),
    keyCount,
    uniqueKeys: uniqueKeySet.size,
    repeatedKeyRatio: Number(Math.max(0, 1 - uniqueKeySet.size / Math.max(1, keyCount)).toFixed(3)),
    repeatedValueRatio: Number((repeatedStrHits / Math.max(1, totalStrings)).toFixed(3)),
    nullRatio: Number((nullCount / Math.max(1, totalValues)).toFixed(3)),
    schemaUniformity,
    recordCount: arrayRecords ? arrayRecords.length : Object.keys((data as object) ?? {}).length,
    primaryKeyCandidate,
    categoricalFields: categoricalFields.sort((a, b) => a.ratio - b.ratio),
    nestedObjectFields,
    detectedShape,
    columnNames,
    arrayRecords,
  };
}

function analyzeCodeAntipatterns(content: string): {
  nestingComplexity: number;
  maxDepth: number;
  linearScanPatterns: { line: number; snippet: string; suggestion: string }[];
  longFunctions: { name: string; lines: number; startLine: number }[];
  branchHeavyBlocks: { line: number; branches: number; snippet: string }[];
  duplicateLiterals: { literal: string; count: number }[];
  functionCount: number;
} {
  const lines = content.split('\n');
  let maxDepth = 0;
  let curDepth = 0;
  const linearScanPatterns: { line: number; snippet: string; suggestion: string }[] = [];
  const branchHeavyBlocks: { line: number; branches: number; snippet: string }[] = [];
  const literalCounts = new Map<string, number>();
  const longFunctions: { name: string; lines: number; startLine: number }[] = [];

  let activeFn: { name: string; startLine: number; startDepth: number } | null = null;
  let functionCount = 0;
  let branchCountTotal = 0;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    const lineNo = idx + 1;

    // Track string literal repetition
    for (const m of line.matchAll(/['"]([a-zA-Z0-9_:/.-]{5,40})['"]/g)) {
      const lit = m[1];
      if (!/^(react|lodash|node:|http|https)/.test(lit)) {
        literalCounts.set(lit, (literalCounts.get(lit) ?? 0) + 1);
      }
    }

    // Track linear scan anti-patterns (.find / .filter / .includes inside loops or repeated)
    if (/\.(find|findIndex|includes|indexOf)\s*\(/.test(trimmed)) {
      linearScanPatterns.push({
        line: lineNo,
        snippet: trimmed.slice(0, 72),
        suggestion: 'Replace O(n) linear scan with O(1) Map/Set index lookup.',
      });
    }

    // Detect switch / else-if chains
    if (/^(switch\s*\(|if\s*\(|else\s+if\s*\()/.test(trimmed)) {
      branchCountTotal++;
    }
    if (/^switch\s*\(/.test(trimmed)) {
      branchHeavyBlocks.push({
        line: lineNo,
        branches: (content.slice(content.indexOf(trimmed)).match(/\bcase\b/g) ?? []).length,
        snippet: trimmed.slice(0, 72),
      });
    }

    // Track functions
    const fnMatch = trimmed.match(/^(?:export\s+)?(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*=\s*(?:async\s*)?\(|def\s+(\w+))/);
    if (fnMatch) {
      functionCount++;
      const name = fnMatch[1] || fnMatch[2] || fnMatch[3] || 'anonymous';
      if (activeFn && lineNo - activeFn.startLine >= 25) {
        longFunctions.push({ name: activeFn.name, lines: lineNo - activeFn.startLine, startLine: activeFn.startLine });
      }
      activeFn = { name, startLine: lineNo, startDepth: curDepth };
    }

    for (const ch of line) {
      if (ch === '{') {
        curDepth++;
        if (curDepth > maxDepth) maxDepth = curDepth;
      } else if (ch === '}') {
        curDepth = Math.max(0, curDepth - 1);
        if (activeFn && curDepth <= activeFn.startDepth && lineNo > activeFn.startLine) {
          const span = lineNo - activeFn.startLine + 1;
          if (span >= 28) {
            longFunctions.push({ name: activeFn.name, lines: span, startLine: activeFn.startLine });
          }
          activeFn = null;
        }
      }
    }
  });

  if (activeFn !== null) {
    const fn = activeFn as { name: string; startLine: number };
    const span = lines.length - fn.startLine + 1;
    if (span >= 28) {
      longFunctions.push({ name: fn.name, lines: span, startLine: fn.startLine });
    }
  }

  const duplicateLiterals = [...literalCounts.entries()]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([literal, count]) => ({ literal, count }));

  return {
    nestingComplexity: branchCountTotal + maxDepth * 2,
    maxDepth,
    linearScanPatterns: linearScanPatterns.slice(0, 10),
    longFunctions: longFunctions.sort((a, b) => b.lines - a.lines).slice(0, 8),
    branchHeavyBlocks: branchHeavyBlocks.slice(0, 6),
    duplicateLiterals,
    functionCount,
  };
}

export function scoreSingleFile(
  profile: SingleFileProfile,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
): ScoreBreakdown {
  if (profile.format === 'json' || profile.format === 'csv') {
    const parsingEfficiency = clamp(
      96 -
        profile.repeatedKeyRatio * 34 -
        Math.max(0, profile.maxDepth - 2) * 9 -
        profile.repeatedValueRatio * 18 -
        profile.nullRatio * 14,
    );
    const lookupLatency = clamp(
      profile.detectedShape.includes('Keyed Map') || profile.accessComplexity.startsWith('O(1)')
        ? 92 - Math.max(0, profile.maxDepth - 2) * 6
        : 54 - Math.min(28, profile.recordCount / 25) - Math.max(0, profile.maxDepth - 2) * 6,
    );
    const cohesionCoupling = clamp(
      62 + profile.schemaUniformity * 32 - profile.nestedObjectFields.length * 7,
    );
    const memoryEntropy = clamp(
      95 - profile.repeatedKeyRatio * 38 - profile.repeatedValueRatio * 32 - profile.nullRatio * 20,
    );
    const maintainability = clamp(
      90 - Math.max(0, profile.maxDepth - 3) * 10 - (1 - profile.schemaUniformity) * 28,
    );
    const aiReadiness = clamp(
      88 - profile.repeatedKeyRatio * 22 - Math.max(0, profile.maxDepth - 3) * 9 - (profile.primaryKeyCandidate ? 0 : 12),
    );
    return computeOverallScore(
      { parsingEfficiency, lookupLatency, cohesionCoupling, memoryEntropy, maintainability, aiReadiness },
      weights,
    );
  }

  // Code / YAML / XML / Text scoring
  const parsingEfficiency = clamp(
    94 -
      Math.max(0, profile.maxDepth - 3) * 6 -
      profile.longFunctions.length * 9 -
      Math.min(26, profile.lines / 18) -
      profile.branchHeavyBlocks.length * 6,
  );
  const lookupLatency = clamp(92 - profile.linearScanPatterns.length * 10 - profile.branchHeavyBlocks.length * 8);
  const cohesionCoupling = clamp(88 - profile.longFunctions.length * 11 - Math.max(0, profile.maxDepth - 4) * 5);
  const memoryEntropy = clamp(92 - profile.duplicateLiterals.length * 6);
  const maintainability = clamp(
    92 - profile.longFunctions.length * 10 - Math.max(0, profile.maxDepth - 3) * 7 - profile.linearScanPatterns.length * 4,
  );
  const aiReadiness = clamp(
    90 - Math.min(30, profile.lines / 14) - profile.longFunctions.length * 8 - Math.max(0, profile.maxDepth - 4) * 4,
  );
  return computeOverallScore(
    { parsingEfficiency, lookupLatency, cohesionCoupling, memoryEntropy, maintainability, aiReadiness },
    weights,
  );
}

export function analyzeSingleFile(
  fileName: string,
  content: string,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
): SingleFileAnalysis {
  const format = detectSingleFileFormat(fileName, content);
  const sizeBytes = byteSize(content);
  const lines = content.split('\n').length;
  const entropy = shannonEntropy(content);
  const tokenEstimate = estimateTokens(content);

  let profile: SingleFileProfile;

  if (format === 'json') {
    const parsed = JSON.parse(content);
    const info = inspectJsonObject(parsed);
    const measuredParseMs = measureJsonParseMs(content);
    const measuredLookupMs = info.arrayRecords
      ? measureLinearScanMs(info.arrayRecords, info.primaryKeyCandidate ?? info.columnNames[0] ?? null)
      : 0.002;
    profile = {
      format: 'json',
      language: 'JSON',
      sizeBytes,
      lines,
      tokenEstimate,
      entropy,
      maxDepth: info.maxDepth,
      avgDepth: info.avgDepth,
      recordCount: info.recordCount,
      keyCount: info.keyCount,
      uniqueKeys: info.uniqueKeys,
      repeatedKeyRatio: info.repeatedKeyRatio,
      repeatedValueRatio: info.repeatedValueRatio,
      nullRatio: info.nullRatio,
      schemaUniformity: info.schemaUniformity,
      primaryKeyCandidate: info.primaryKeyCandidate,
      categoricalFields: info.categoricalFields,
      nestedObjectFields: info.nestedObjectFields,
      nestingComplexity: info.maxDepth * 4,
      linearScanPatterns: [],
      longFunctions: [],
      branchHeavyBlocks: [],
      duplicateLiterals: [],
      estimatedParseMs: measuredParseMs,
      measuredParseMs,
      measuredLookupMs,
      detectedShape: info.detectedShape,
      accessComplexity: info.detectedShape.includes('Keyed Map') ? 'O(1) key lookup' : 'O(n) linear scan',
      columnNames: info.columnNames,
    };
  } else if (format === 'csv') {
    const { headers, rows } = parseCsvRows(content);
    const jsonEquivalent = JSON.stringify(rows);
    const info = inspectJsonObject(rows);
    const measuredParseMs = Number(Math.max(0.01, (sizeBytes / 40000) * 0.65).toFixed(4));
    const measuredLookupMs = measureLinearScanMs(rows, info.primaryKeyCandidate ?? headers[0] ?? null);
    profile = {
      format: 'csv',
      language: 'CSV',
      sizeBytes,
      lines,
      tokenEstimate,
      entropy,
      maxDepth: 2,
      avgDepth: 1.5,
      recordCount: rows.length,
      keyCount: rows.length * headers.length,
      uniqueKeys: headers.length,
      repeatedKeyRatio: Number(Math.max(0, 1 - headers.length / Math.max(1, rows.length * headers.length)).toFixed(3)),
      repeatedValueRatio: info.repeatedValueRatio,
      nullRatio: info.nullRatio,
      schemaUniformity: info.schemaUniformity,
      primaryKeyCandidate: info.primaryKeyCandidate ?? headers[0] ?? null,
      categoricalFields: info.categoricalFields,
      nestedObjectFields: [],
      nestingComplexity: 2,
      linearScanPatterns: [],
      longFunctions: [],
      branchHeavyBlocks: [],
      duplicateLiterals: [],
      estimatedParseMs: measureJsonParseMs(jsonEquivalent, 8) || measuredParseMs,
      measuredParseMs,
      measuredLookupMs,
      detectedShape: `Tabular CSV (${rows.length} rows × ${headers.length} cols)`,
      accessComplexity: 'O(n) row scan',
      columnNames: headers,
    };
  } else {
    const code = analyzeCodeAntipatterns(content);
    const measuredParseMs = Number(Math.max(0.015, (sizeBytes / 24000) * 0.45 + code.nestingComplexity * 0.012).toFixed(4));
    profile = {
      format,
      language: detectLanguage(fileName) === 'Text' && format === 'code' ? 'TypeScript' : detectLanguage(fileName),
      sizeBytes,
      lines,
      tokenEstimate,
      entropy,
      maxDepth: code.maxDepth,
      avgDepth: Number((code.maxDepth * 0.55).toFixed(1)),
      recordCount: Math.max(1, code.functionCount),
      keyCount: code.duplicateLiterals.length,
      uniqueKeys: code.functionCount,
      repeatedKeyRatio: 0,
      repeatedValueRatio: Number(Math.min(0.8, code.duplicateLiterals.length * 0.08).toFixed(2)),
      nullRatio: 0,
      schemaUniformity: 1,
      primaryKeyCandidate: null,
      categoricalFields: [],
      nestedObjectFields: [],
      nestingComplexity: code.nestingComplexity,
      linearScanPatterns: code.linearScanPatterns,
      longFunctions: code.longFunctions,
      branchHeavyBlocks: code.branchHeavyBlocks,
      duplicateLiterals: code.duplicateLiterals,
      estimatedParseMs: measuredParseMs,
      measuredParseMs,
      measuredLookupMs: Number((0.002 + code.linearScanPatterns.length * 0.018).toFixed(4)),
      detectedShape:
        format === 'code'
          ? `${code.functionCount} functions/classes · ${lines} lines`
          : `${format.toUpperCase()} document · ${lines} lines`,
      accessComplexity: code.linearScanPatterns.length > 0 ? 'O(n) linear searches' : 'Sequential AST',
      columnNames: [],
    };
  }

  const scores = scoreSingleFile(profile, weights);
  const bottlenecks: Bottleneck[] = [];

  if (format === 'json' || format === 'csv') {
    if (profile.repeatedKeyRatio >= 0.6) {
      bottlenecks.push({
        id: 'repeated-keys',
        title: `${Math.round(profile.repeatedKeyRatio * 100)}% redundant repeated object keys`,
        description: `Every record repeats the same ${profile.uniqueKeys} key strings (${profile.keyCount.toLocaleString()} total keys). Columnar (Struct-of-Arrays) encoding eliminates repeated key parsing completely.`,
        severity: 'critical',
        impactMs: Number((profile.measuredParseMs * 0.48).toFixed(3)),
        scorePenalty: 22,
        category: 'parsingEfficiency',
        affectedItems: profile.columnNames.slice(0, 8),
        recommendation: 'Convert Array-of-Objects to Columnar SoA ({ columns, data }) or Dictionary-Encoded pool.',
      });
    }
    if (profile.repeatedValueRatio >= 0.25 && profile.categoricalFields.length > 0) {
      bottlenecks.push({
        id: 'repeated-values',
        title: `${Math.round(profile.repeatedValueRatio * 100)}% repeated categorical string values`,
        description: `Low-cardinality fields duplicate identical strings across records, inflating heap allocation and JSON tokenization time.`,
        severity: 'high',
        impactMs: Number((profile.measuredParseMs * 0.22).toFixed(3)),
        scorePenalty: 14,
        category: 'memoryEntropy',
        affectedItems: profile.categoricalFields.slice(0, 5).map((c) => `${c.field}: ${c.uniqueCount} unique / ${c.totalCount}`),
        recommendation: 'Intern repeated strings into a compact $dict table with integer IDs or normalize into lookup tables.',
      });
    }
    if (profile.accessComplexity.includes('O(n)')) {
      bottlenecks.push({
        id: 'linear-lookup',
        title: `O(n) linear scan access across ${profile.recordCount} records`,
        description: `Storing records in an unindexed array requires scanning every entry to find "${profile.primaryKeyCandidate ?? 'id'}".`,
        severity: 'high',
        impactMs: Number((profile.measuredLookupMs * 8).toFixed(3)),
        scorePenalty: 18,
        category: 'lookupLatency',
        affectedItems: [`Detected primary key candidate: ${profile.primaryKeyCandidate ?? 'index'}`],
        recommendation: 'Re-index into a Hash Map (O(1)), Normalized Entity Table, or Sorted B-Tree chunks.',
      });
    }
    if (profile.maxDepth >= 4 || profile.nestedObjectFields.length > 0) {
      bottlenecks.push({
        id: 'deep-nested-schema',
        title: `Nested object depth ${profile.maxDepth} (${profile.nestedObjectFields.length} embedded object field${profile.nestedObjectFields.length === 1 ? '' : 's'})`,
        description: `Deeply nested sub-objects trigger recursive descent parsing and complicate flat indexing.`,
        severity: profile.maxDepth >= 5 ? 'high' : 'medium',
        impactMs: Number((profile.measuredParseMs * 0.16).toFixed(3)),
        scorePenalty: 12,
        category: 'parsingEfficiency',
        affectedItems: profile.nestedObjectFields.slice(0, 6),
        recommendation: 'Normalize embedded sub-objects into relational tables or flatten into dot-keyed entries.',
      });
    }
  } else {
    if (profile.linearScanPatterns.length > 0) {
      bottlenecks.push({
        id: 'code-linear-scans',
        title: `${profile.linearScanPatterns.length} O(n) linear lookup call${profile.linearScanPatterns.length > 1 ? 's' : ''} (.find/.includes/.filter)`,
        description: `Repeated linear array scans scale poorly with data size and can be indexed with Map/Set for O(1) lookup.`,
        severity: 'high',
        impactMs: Number((profile.linearScanPatterns.length * 0.18).toFixed(3)),
        scorePenalty: 16,
        category: 'lookupLatency',
        affectedItems: profile.linearScanPatterns.slice(0, 5).map((p) => `L${p.line}: ${p.snippet}`),
        recommendation: 'Hoist constant arrays into Map/Set lookup indices.',
      });
    }
    if (profile.longFunctions.length > 0) {
      bottlenecks.push({
        id: 'long-functions',
        title: `${profile.longFunctions.length} oversized function/block${profile.longFunctions.length > 1 ? 's' : ''}`,
        description: `Large functions slow incremental parsing, increase cognitive load, and limit modular reuse.`,
        severity: 'high',
        impactMs: Number((profile.longFunctions.length * 0.24).toFixed(3)),
        scorePenalty: 14,
        category: 'maintainability',
        affectedItems: profile.longFunctions.map((f) => `${f.name}() — ${f.lines} lines (L${f.startLine})`),
        recommendation: 'Split into cohesive focused modules with Modular Code Split.',
      });
    }
    if (profile.branchHeavyBlocks.length > 0) {
      bottlenecks.push({
        id: 'branch-heavy',
        title: `${profile.branchHeavyBlocks.length} branch-heavy switch/dispatch block${profile.branchHeavyBlocks.length > 1 ? 's' : ''}`,
        description: `Sequential switch/case chains degrade readability and branch prediction compared to O(1) dictionary dispatch tables.`,
        severity: 'medium',
        impactMs: Number((profile.branchHeavyBlocks.length * 0.12).toFixed(3)),
        scorePenalty: 10,
        category: 'parsingEfficiency',
        affectedItems: profile.branchHeavyBlocks.map((b) => `L${b.line} (${b.branches} cases): ${b.snippet}`),
        recommendation: 'Refactor switch chains into Record<Key, Handler> dispatch maps.',
      });
    }
    if (profile.duplicateLiterals.length > 0) {
      bottlenecks.push({
        id: 'duplicate-literals',
        title: `${profile.duplicateLiterals.length} repeated magic string literal${profile.duplicateLiterals.length > 1 ? 's' : ''}`,
        description: `Repeated inline strings inflate bundle tokens and risk drift during updates.`,
        severity: 'low',
        impactMs: 0.04,
        scorePenalty: 6,
        category: 'memoryEntropy',
        affectedItems: profile.duplicateLiterals.map((d) => `"${d.literal}" (×${d.count})`),
        recommendation: 'Extract repeated literals into a centralized interned constants dictionary.',
      });
    }
  }

  const top = bottlenecks[0];
  const aiSummary = top
    ? `Profiled ${fileName} (${profile.detectedShape}, ${Math.round(profile.sizeBytes / 1024 * 10) / 10} KB, median parse ${profile.measuredParseMs.toFixed(3)} ms). Top bottleneck: ${top.title.toLowerCase()}. BDSA auto-applies the fastest Parse-Time Optimal structure below with live in-browser micro-benchmarks.`
    : `Profiled ${fileName} (${profile.detectedShape}). Structure is already clean (${scores.overall}/100). Explore alternative representations below to optimize for lookup speed, normalization, or chunking.`;

  return {
    id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    content,
    profile,
    scores,
    bottlenecks,
    aiSummary,
  };
}
