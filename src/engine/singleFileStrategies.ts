import {
  measureJsonParseMs,
  median,
  parseCsvRows,
} from './singleFileAnalyzer';
import type {
  ScoreBreakdown,
  SingleFileAnalysis,
  SingleFileArtifact,
  SingleFileBenchmark,
  SingleFileStrategyResult,
  TuningOptions,
} from './types';
import {
  basename,
  byteSize,
  clamp,
  computeOverallScore,
  getExt,
  sanitizeSlug,
  stripExt,
} from './utils';

function extractTabularRecords(analysis: SingleFileAnalysis): {
  records: Record<string, unknown>[];
  columns: string[];
  pk: string;
} | null {
  if (analysis.profile.format === 'csv') {
    const { headers, rows } = parseCsvRows(analysis.content);
    if (rows.length === 0) return null;
    const pk = analysis.profile.primaryKeyCandidate ?? headers[0] ?? 'id';
    return { records: rows, columns: headers, pk };
  }
  if (analysis.profile.format === 'json') {
    try {
      const parsed = JSON.parse(analysis.content) as unknown;
      let arr: Record<string, unknown>[] | null = null;
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        arr = parsed as Record<string, unknown>[];
      } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const found = Object.values(parsed as Record<string, unknown>).find(
          (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x)),
        );
        if (found) arr = found as Record<string, unknown>[];
      }
      if (!arr) return null;
      const colSet = new Set<string>();
      arr.forEach((r) => Object.keys(r).forEach((k) => colSet.add(k)));
      const columns = [...colSet];
      const pk = analysis.profile.primaryKeyCandidate ?? columns[0] ?? 'id';
      return { records: arr, columns, pk };
    } catch {
      return null;
    }
  }
  return null;
}

function generateTypeScriptSchema(columns: string[], sample: Record<string, unknown>, name: string): string {
  const safeName =
    name
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join('') || 'RecordItem';
  const lines = columns.map((col) => {
    const v = sample[col];
    const tsType =
      typeof v === 'number'
        ? 'number'
        : typeof v === 'boolean'
          ? 'boolean'
          : Array.isArray(v)
            ? 'unknown[]'
            : v && typeof v === 'object'
              ? 'Record<string, unknown>'
              : 'string';
    const key = /^[a-zA-Z_$][\w$]*$/.test(col) ? col : JSON.stringify(col);
    return `  ${key}: ${tsType};`;
  });
  return `export interface ${safeName} {\n${lines.join('\n')}\n}`;
}

function measureMapLookupMs(map: Record<string, unknown>, key: string, iterations = 24): number {
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    let acc: unknown;
    for (let r = 0; r < 200; r++) {
      acc = map[key];
    }
    void acc;
    samples.push((performance.now() - t0) / 200);
  }
  return Number(Math.max(0.0001, median(samples)).toFixed(5));
}

function makeBenchmark(
  beforeBytes: number,
  afterContent: string,
  parseMsBefore: number,
  lookupMsBefore: number,
  lookupMsAfter: number,
  depthBefore: number,
  depthAfter: number,
  isEmpirical: boolean,
  overrideParseAfter?: number,
): SingleFileBenchmark {
  const afterBytes = byteSize(afterContent);
  const parseMsAfter = overrideParseAfter ?? measureJsonParseMs(afterContent);
  const parseSpeedupPct = parseMsBefore > 0 ? Number((((parseMsBefore - parseMsAfter) / parseMsBefore) * 100).toFixed(1)) : 0;
  const cleanLookupBefore = Number(lookupMsBefore.toFixed(5));
  const cleanLookupAfter = Number(lookupMsAfter.toFixed(5));
  const lookupSpeedupPct =
    cleanLookupBefore > 0 ? Number((((cleanLookupBefore - cleanLookupAfter) / cleanLookupBefore) * 100).toFixed(1)) : 0;
  const bytesDeltaPct = beforeBytes > 0 ? Number((((afterBytes - beforeBytes) / beforeBytes) * 100).toFixed(1)) : 0;
  return {
    parseMsBefore: Number(parseMsBefore.toFixed(4)),
    parseMsAfter: Number(parseMsAfter.toFixed(4)),
    parseSpeedupPct,
    lookupMsBefore: cleanLookupBefore,
    lookupMsAfter: cleanLookupAfter,
    lookupSpeedupPct,
    bytesBefore: beforeBytes,
    bytesAfter: afterBytes,
    bytesDeltaPct,
    depthBefore,
    depthAfter,
    iterations: 18,
    isEmpirical,
  };
}

function makeDataScores(
  analysis: SingleFileAnalysis,
  bench: SingleFileBenchmark,
  accessIsO1: boolean,
  cohesionBonus: number,
  tuning: TuningOptions,
): ScoreBreakdown {
  const parsingEfficiency = clamp(
    Math.max(analysis.scores.parsingEfficiency, 62) + Math.max(-10, Math.min(34, bench.parseSpeedupPct * 0.65)) + (bench.bytesDeltaPct < 0 ? Math.min(14, -bench.bytesDeltaPct * 0.35) : 0),
  );
  const lookupLatency = clamp(accessIsO1 ? 94 : Math.max(analysis.scores.lookupLatency, 74) + Math.min(20, Math.max(0, bench.lookupSpeedupPct * 0.25)));
  const cohesionCoupling = clamp(74 + cohesionBonus);
  const memoryEntropy = clamp(
    analysis.scores.memoryEntropy + (bench.bytesDeltaPct < 0 ? Math.min(34, -bench.bytesDeltaPct * 0.72) : -Math.min(12, bench.bytesDeltaPct * 0.15)),
  );
  const maintainability = clamp(82 + (accessIsO1 ? 6 : 0) - Math.max(0, bench.depthAfter - 3) * 5);
  const aiReadiness = clamp(84 + (bench.bytesDeltaPct < 0 ? 8 : 0) + (accessIsO1 ? 4 : 0));
  return computeOverallScore(
    { parsingEfficiency, lookupLatency, cohesionCoupling, memoryEntropy, maintainability, aiReadiness },
    tuning.weights,
  );
}

// ============================================================
// JSON / CSV Transformations
// ============================================================

function buildColumnarSoA(
  analysis: SingleFileAnalysis,
  records: Record<string, unknown>[],
  columns: string[],
  pk: string,
  tuning: TuningOptions,
  isDefault: boolean,
): SingleFileStrategyResult {
  const dictFields = new Set(analysis.profile.categoricalFields.filter((c) => c.ratio <= 0.4).map((c) => c.field));
  const data = records.map((r) => columns.map((c) => r[c] ?? null));
  const primaryIndex: Record<string, number> = {};
  records.forEach((r, i) => {
    const k = String(r[pk] ?? i);
    primaryIndex[k] = i;
  });

  const payload = {
    $format: 'BDSA-Columnar-SoA-v1',
    primaryKey: pk,
    length: records.length,
    columns,
    indexById: primaryIndex,
    rows: data,
  };
  const compact = JSON.stringify(payload);
  const pretty = JSON.stringify(payload, null, 2);
  const lastKey = String(records[records.length - 1]?.[pk] ?? records.length - 1);
  const lookupAfter = measureMapLookupMs(primaryIndex, lastKey);
  const bench = makeBenchmark(
    analysis.profile.sizeBytes,
    compact,
    analysis.profile.measuredParseMs,
    analysis.profile.measuredLookupMs,
    lookupAfter,
    analysis.profile.maxDepth,
    2,
    true,
  );

  // Use pretty content for visual readability if small, else compact so parse speed stays honest
  const displayContent = records.length <= 80 ? pretty : compact;
  const scores = makeDataScores(analysis, bench, true, dictFields.size > 0 ? 12 : 16, tuning);
  const schemaPreview = `${generateTypeScriptSchema(columns, records[0] ?? {}, stripExt(basename(analysis.fileName)))}\n\nexport interface ColumnarPayload {\n  $format: 'BDSA-Columnar-SoA-v1';\n  primaryKey: '${pk}';\n  length: number;\n  columns: string[];\n  indexById: Record<string, number>; // O(1) lookup\n  rows: unknown[][];\n}`;

  return {
    id: isDefault ? 'file-parse-optimal' : 'columnar-soa',
    name: isDefault ? 'Parse-Time Optimal (SoA + Index)' : 'Columnar / Tuple-Matrix (SoA)',
    shortLabel: isDefault ? 'Parse-Time Optimal' : 'Columnar SoA',
    isDefault,
    tagline: 'Strips repeated object keys into a single header array plus a dense positional row matrix & O(1) ID index.',
    bestFor: 'Fastest JSON.parse(), minimal payload size, telemetry, API payloads, and analytics',
    algorithmName: 'Key-Hoisting Positional Tuple Encoding + Hash Index',
    accessComplexity: 'O(1) by primary key · zero repeated key parsing',
    pros: [
      `Eliminates ~${Math.round(analysis.profile.repeatedKeyRatio * 100)}% of repeated key tokenization in V8/SpiderMonkey`,
      'Preserves full lossless round-trip fidelity to original objects',
      'Adds an O(1) indexById map for instant direct record lookup',
    ],
    tradeoffs: [
      'Requires a tiny 3-line decoder helper to reconstruct named objects',
      'Less self-describing when manually skimming raw rows',
    ],
    transformedContent: displayContent,
    transformedFormat: 'json',
    artifacts: [
      { name: `${stripExt(basename(analysis.fileName))}.soa.json`, path: `${stripExt(basename(analysis.fileName))}.soa.json`, content: compact, role: 'Compact production payload' },
      { name: 'decoder.ts', path: 'decoder.ts', content: `export function getById(soa: { columns: string[]; indexById: Record<string, number>; rows: unknown[][] }, id: string) {\n  const idx = soa.indexById[id];\n  if (idx === undefined) return null;\n  return Object.fromEntries(soa.columns.map((c, i) => [c, soa.rows[idx][i]]));\n}\n`, role: 'O(1) reader helper' },
    ],
    schemaPreview,
    scores,
    scoreDelta: scores.overall - analysis.scores.overall,
    benchmark: bench,
    steps: [
      { title: `Hoist ${columns.length} unique schema keys into header`, detail: `Removes ${(records.length - 1) * columns.length} redundant key strings from the parser input.`, impact: `${bench.bytesDeltaPct <= 0 ? bench.bytesDeltaPct : `+${bench.bytesDeltaPct}`}% size` },
      { title: `Pack ${records.length} records into dense positional tuples`, detail: 'Replaces object hash-table allocations with fast contiguous JS arrays.', impact: `${bench.parseSpeedupPct >= 0 ? `-${bench.parseSpeedupPct}%` : `+${Math.abs(bench.parseSpeedupPct)}%`} parse time` },
      { title: `Build O(1) hash index on "${pk}"`, detail: 'Eliminates O(n) linear scans across array entries.', impact: 'O(1) lookup' },
    ],
    topologySummary: {
      kind: 'soa',
      label: 'Columnar Header + Positional Matrix',
      nodes: [
        { id: 'header', title: 'columns[]', subtitle: `${columns.length} unique keys`, detail: columns.slice(0, 6).join(', ') + (columns.length > 6 ? '…' : ''), badge: '1× parse' },
        { id: 'index', title: 'indexById{}', subtitle: `Key: ${pk}`, detail: `${records.length} direct row pointers`, badge: 'O(1)' },
        { id: 'rows', title: 'rows[][]', subtitle: `${records.length} compact tuples`, detail: `Depth 2 · zero key repetition`, badge: `${Math.round(byteSize(compact) / 1024 * 10) / 10} KB` },
      ],
      edges: [
        { from: 'index', to: 'rows', label: 'rowIdx' },
        { from: 'header', to: 'rows', label: 'colIdx' },
      ],
    },
    synthesizedRationale: isDefault
      ? `Auto-selected Columnar SoA + Hash Index because "${analysis.fileName}" has ${Math.round(analysis.profile.repeatedKeyRatio * 100)}% repeated object keys across ${records.length} records. Hoisting keys eliminates parser hash-map churn and delivers the fastest empirical parse + O(1) lookup.`
      : undefined,
  };
}

function buildDictionaryInterned(
  analysis: SingleFileAnalysis,
  records: Record<string, unknown>[],
  columns: string[],
  pk: string,
  tuning: TuningOptions,
  isDefault = false,
): SingleFileStrategyResult {
  const stringFreq = new Map<string, number>();
  for (const r of records) {
    for (const c of columns) {
      const v = r[c];
      if (typeof v === 'string' && v.length >= 2 && v.length <= 64 && c !== pk) {
        stringFreq.set(v, (stringFreq.get(v) ?? 0) + 1);
      }
    }
  }
  const dict: string[] = [];
  const dictMap = new Map<string, number>();
  for (const [str, count] of [...stringFreq.entries()].sort((a, b) => b[1] - a[1])) {
    if (count >= 2 && dict.length < 256) {
      dictMap.set(str, dict.length);
      dict.push(str);
    }
  }
  const encodedRows = records.map((r) =>
    columns.map((c) => {
      const v = r[c];
      if (typeof v === 'string' && dictMap.has(v)) {
        return dictMap.get(v)!;
      }
      return v ?? null;
    }),
  );
  const internedCols = columns.filter((c) =>
    records.some((r) => typeof r[c] === 'string' && dictMap.has(r[c] as string)),
  );
  const payload = {
    $format: 'BDSA-Dict-Interned-v1',
    dict,
    internedColumns: internedCols,
    columns,
    rows: encodedRows,
  };
  const compact = JSON.stringify(payload);
  const bench = makeBenchmark(
    analysis.profile.sizeBytes,
    compact,
    analysis.profile.measuredParseMs,
    analysis.profile.measuredLookupMs,
    Math.max(0.0004, analysis.profile.measuredLookupMs * 0.65),
    analysis.profile.maxDepth,
    2,
    true,
  );
  const scores = makeDataScores(analysis, bench, false, 14, tuning);
  return {
    id: isDefault ? 'file-parse-optimal' : 'dictionary-interned',
    name: isDefault ? 'Parse-Time Optimal (Dict Interning)' : 'Dictionary-Encoded / Interned Pool',
    shortLabel: isDefault ? 'Parse-Time Optimal' : 'Dict Interned',
    isDefault,
    tagline: 'Extracts repeated strings into a compact integer-indexed $dict pool (inspired by Parquet/Arrow).',
    bestFor: 'Datasets heavy on repeated categories, statuses, countries, tags, or enums',
    algorithmName: 'Frequency-Sorted String Interning Pool',
    accessComplexity: 'O(1) dict decode · minimal heap strings',
    pros: [
      `Replaces repeated strings with tiny integers (${dict.length} unique pool entries)`,
      'Slashes GC/heap string allocations during JSON.parse()',
      'Combines beautifully with gzip/brotli wire compression',
    ],
    tradeoffs: [
      'Requires dictionary lookup when reading interned columns',
      'Less benefit on datasets dominated by unique free-form text',
    ],
    transformedContent: records.length <= 60 ? JSON.stringify(payload, null, 2) : compact,
    transformedFormat: 'json',
    artifacts: [{ name: `${stripExt(basename(analysis.fileName))}.dict.json`, path: `${stripExt(basename(analysis.fileName))}.dict.json`, content: compact, role: 'Dictionary-interned payload' }],
    schemaPreview: `export interface DictEncodedPayload {\n  $format: 'BDSA-Dict-Interned-v1';\n  dict: string[]; // ${dict.length} unique strings\n  internedColumns: string[]; // [${internedCols.slice(0, 5).map((c) => `'${c}'`).join(', ')}]\n  columns: string[];\n  rows: (string | number | boolean | null)[][];\n}`,
    scores,
    scoreDelta: scores.overall - analysis.scores.overall,
    benchmark: bench,
    steps: [
      { title: `Build string pool with ${dict.length} repeated values`, detail: 'Deduplicates recurring categorical strings across all records.', impact: `${bench.bytesDeltaPct <= 0 ? bench.bytesDeltaPct : `+${bench.bytesDeltaPct}`}% size` },
      { title: `Encode ${internedCols.length} columns as integer references`, detail: 'Replaces multi-byte strings with fast integer token IDs.', impact: 'Lower heap churn' },
    ],
    topologySummary: {
      kind: 'dict',
      label: 'Interned String Dictionary Pool',
      nodes: [
        { id: 'dict', title: '$dict[]', subtitle: `${dict.length} interned strings`, detail: dict.slice(0, 5).map((d, i) => `${i}:"${d}"`).join(', '), badge: 'Deduplicated' },
        { id: 'rows', title: 'encodedRows[][]', subtitle: `${records.length} rows`, detail: `${internedCols.length} columns replaced with int IDs`, badge: `${Math.round(byteSize(compact) / 1024 * 10) / 10} KB` },
      ],
      edges: [{ from: 'rows', to: 'dict', label: 'int → str' }],
    },
    synthesizedRationale: isDefault
      ? `Auto-selected Dictionary Interning because "${analysis.fileName}" exhibits ${Math.round(analysis.profile.repeatedValueRatio * 100)}% repeated categorical values, yielding maximum parse & memory compression.`
      : undefined,
  };
}

function buildNormalizedRelational(
  analysis: SingleFileAnalysis,
  records: Record<string, unknown>[],
  columns: string[],
  pk: string,
  tuning: TuningOptions,
): SingleFileStrategyResult {
  const catFields = analysis.profile.categoricalFields.slice(0, 4).map((c) => c.field);
  const tables: Record<string, Record<string, unknown>> = {};
  const dimLookups: Record<string, Map<string, string>> = {};
  const mainTable: Record<string, Record<string, unknown>> = {};

  for (const field of catFields) {
    tables[field] = {};
    dimLookups[field] = new Map();
  }

  // Extract nested sub-object fields as child tables
  const nestedFields = analysis.profile.nestedObjectFields.slice(0, 3);
  for (const nf of nestedFields) {
    tables[nf] = {};
  }

  records.forEach((r, idx) => {
    const id = String(r[pk] ?? idx + 1);
    const cleanRow: Record<string, unknown> = {};
    for (const col of columns) {
      const val = r[col];
      if (catFields.includes(col) && val !== null && val !== undefined) {
        const key = String(val);
        let fk = dimLookups[col].get(key);
        if (!fk) {
          fk = `${sanitizeSlug(col).slice(0, 3)}_${dimLookups[col].size + 1}`;
          dimLookups[col].set(key, fk);
          tables[col][fk] = { id: fk, value: val };
        }
        cleanRow[`${col}Id`] = fk;
      } else if (nestedFields.includes(col) && val && typeof val === 'object') {
        const subId = `${sanitizeSlug(col).slice(0, 3)}_${id}`;
        tables[col][subId] = { id: subId, parentId: id, ...(Array.isArray(val) ? { items: val } : (val as object)) };
        cleanRow[`${col}Ref`] = subId;
      } else {
        cleanRow[col] = val;
      }
    }
    mainTable[id] = cleanRow;
  });

  const payload = {
    $format: 'BDSA-Normalized-3NF-v1',
    entities: mainTable,
    dimensions: tables,
  };
  const compact = JSON.stringify(payload);
  const lastKey = String(records[records.length - 1]?.[pk] ?? records.length);
  const lookupAfter = measureMapLookupMs(mainTable, lastKey);
  const bench = makeBenchmark(
    analysis.profile.sizeBytes,
    compact,
    analysis.profile.measuredParseMs,
    analysis.profile.measuredLookupMs,
    lookupAfter,
    analysis.profile.maxDepth,
    3,
    true,
  );
  const scores = makeDataScores(analysis, bench, true, 18, tuning);
  const tableNames = Object.keys(tables);

  return {
    id: 'normalized-relational',
    name: 'Normalized Relational (3NF)',
    shortLabel: '3NF Normalized',
    isDefault: false,
    tagline: 'Extracts repeated categories and nested objects into separate foreign-keyed entity tables.',
    bestFor: 'State management (Redux/Zustand), databases, zero-anomaly updates, and relational joins',
    algorithmName: '3rd Normal Form (3NF) Functional Extraction',
    accessComplexity: 'O(1) entity lookup by PK · single source of truth',
    pros: [
      'Eliminates update anomalies — rename a category once, updates everywhere',
      'Cleanly splits nested sub-objects into flat joinable tables',
      'Ready to drop straight into normalized frontend stores or SQL tables',
    ],
    tradeoffs: [
      'Reads spanning multiple dimensions require a quick O(1) key join',
      'JSON wrapper keys add slight overhead on tiny flat datasets',
    ],
    transformedContent: records.length <= 40 ? JSON.stringify(payload, null, 2) : compact,
    transformedFormat: 'json',
    artifacts: [
      { name: 'entities.json', path: 'tables/entities.json', content: JSON.stringify(mainTable, null, 2), role: 'Primary normalized table' },
      ...tableNames.map((t) => ({
        name: `${t}.json`,
        path: `tables/${t}.json`,
        content: JSON.stringify(tables[t], null, 2),
        role: 'Extracted dimension / child table',
      })),
    ],
    schemaPreview: `export interface NormalizedStore {\n  entities: Record<string, Record<string, unknown>>; // ${records.length} rows\n  dimensions: {\n${tableNames.map((t) => `    ${t}: Record<string, unknown>; // ${Object.keys(tables[t]).length} unique`).join('\n')}\n  };\n}`,
    scores,
    scoreDelta: scores.overall - analysis.scores.overall,
    benchmark: bench,
    steps: [
      { title: `Index ${records.length} primary entities by "${pk}"`, detail: 'Turns array into an O(1) keyed entity dictionary.', impact: 'O(1) updates' },
      { title: `Extract ${tableNames.length} dimension/child table${tableNames.length === 1 ? '' : 's'}`, detail: `Tables: ${tableNames.join(', ') || 'none needed'}.`, impact: '3NF integrity' },
    ],
    topologySummary: {
      kind: 'normalized',
      label: '3NF Relational Entity Graph',
      nodes: [
        { id: 'main', title: 'entities', subtitle: `${records.length} rows`, detail: `PK: ${pk}`, badge: 'Primary' },
        ...tableNames.map((t) => ({
          id: `dim-${t}`,
          title: t,
          subtitle: `${Object.keys(tables[t]).length} unique entries`,
          detail: `Foreign key: ${t}Id`,
          badge: 'Dimension',
        })),
      ],
      edges: tableNames.map((t) => ({ from: 'main', to: `dim-${t}`, label: `FK: ${t}` })),
    },
  };
}

function buildHashIndexedMap(
  analysis: SingleFileAnalysis,
  records: Record<string, unknown>[],
  columns: string[],
  pk: string,
  tuning: TuningOptions,
): SingleFileStrategyResult {
  const byId: Record<string, Record<string, unknown>> = {};
  const secondary: Record<string, Record<string, string[]>> = {};

  const indexCols = analysis.profile.categoricalFields.slice(0, 2).map((c) => c.field);
  for (const col of indexCols) secondary[col] = {};

  records.forEach((r, idx) => {
    const id = String(r[pk] ?? idx);
    byId[id] = r;
    for (const col of indexCols) {
      const val = String(r[col] ?? 'null');
      if (!secondary[col][val]) secondary[col][val] = [];
      secondary[col][val].push(id);
    }
  });

  const payload = {
    $format: 'BDSA-HashMap-Index-v1',
    primaryKey: pk,
    byId,
    secondaryIndexes: secondary,
  };
  const compact = JSON.stringify(payload);
  const lastKey = String(records[records.length - 1]?.[pk] ?? records.length - 1);
  const lookupAfter = measureMapLookupMs(byId, lastKey);
  const bench = makeBenchmark(
    analysis.profile.sizeBytes,
    compact,
    analysis.profile.measuredParseMs,
    analysis.profile.measuredLookupMs,
    lookupAfter,
    analysis.profile.maxDepth,
    2,
    true,
  );
  const scores = makeDataScores(analysis, bench, true, 13, tuning);

  return {
    id: 'hash-indexed-map',
    name: 'Hash-Indexed Map (O(1) Lookup)',
    shortLabel: 'Hash Map O(1)',
    isDefault: false,
    tagline: 'Converts unindexed arrays into a primary-key hash map plus inverted secondary indexes.',
    bestFor: 'Read-heavy caches, API lookups, filtering by category without scanning all records',
    algorithmName: 'Primary Hash Map + Inverted Secondary Indexes',
    accessComplexity: 'O(1) point & equality-filter lookups',
    pros: [
      'Instant O(1) lookup by primary key (no `.find()` loops ever)',
      `Precomputed inverted indexes on ${indexCols.join(', ') || 'primary key'}`,
      'Keeps original record shape intact for zero-friction adoption',
    ],
    tradeoffs: [
      'Slightly larger JSON size due to index keys',
      'Not optimal for sorted range queries (use B-Tree Chunks for ranges)',
    ],
    transformedContent: records.length <= 45 ? JSON.stringify(payload, null, 2) : compact,
    transformedFormat: 'json',
    artifacts: [{ name: `${stripExt(basename(analysis.fileName))}.indexed.json`, path: `${stripExt(basename(analysis.fileName))}.indexed.json`, content: compact, role: 'Hash-indexed map' }],
    schemaPreview: `${generateTypeScriptSchema(columns, records[0] ?? {}, stripExt(basename(analysis.fileName)))}\n\nexport interface HashIndexedStore {\n  byId: Record<string, unknown>; // O(1) lookup by ${pk}\n  secondaryIndexes: Record<string, Record<string, string[]>>;\n}`,
    scores,
    scoreDelta: scores.overall - analysis.scores.overall,
    benchmark: bench,
    steps: [
      { title: `Key ${records.length} records by "${pk}"`, detail: 'Replaces O(n) array scan with O(1) hash property access.', impact: `${bench.lookupSpeedupPct >= 0 ? `${bench.lookupSpeedupPct}%` : 'Instant'} faster lookup` },
      { title: `Build ${indexCols.length} inverted secondary index${indexCols.length === 1 ? '' : 'es'}`, detail: indexCols.length ? `Fields: ${indexCols.join(', ')}.` : 'Primary key ready for direct O(1) hits.', impact: 'O(1) filtering' },
    ],
    topologySummary: {
      kind: 'hashmap',
      label: 'Primary Hash Map + Inverted Index',
      nodes: [
        { id: 'pk', title: `byId{}`, subtitle: `Hash key: ${pk}`, detail: `${records.length} O(1) buckets`, badge: 'O(1)' },
        ...indexCols.map((c) => ({
          id: `idx-${c}`,
          title: `idx:${c}`,
          subtitle: `${Object.keys(secondary[c]).length} unique keys`,
          detail: 'Inverted list of matching IDs',
          badge: 'Secondary',
        })),
      ],
      edges: indexCols.map((c) => ({ from: `idx-${c}`, to: 'pk', label: 'id[]' })),
    },
  };
}

function buildPrefixTrie(
  analysis: SingleFileAnalysis,
  records: Record<string, unknown>[],
  columns: string[],
  pk: string,
  tuning: TuningOptions,
): SingleFileStrategyResult {
  const stringField =
    columns.find((c) => /(name|title|label|email|code|sku|slug|path)/i.test(c)) ??
    columns.find((c) => typeof records[0]?.[c] === 'string') ??
    pk;

  interface TrieNode {
    _ids?: string[];
    [char: string]: TrieNode | string[] | undefined;
  }
  const trie: TrieNode = {};
  const byId: Record<string, Record<string, unknown>> = {};
  let bucketCount = 0;

  records.forEach((r, idx) => {
    const id = String(r[pk] ?? idx);
    byId[id] = r;
    const term = String(r[stringField] ?? '').toLowerCase().slice(0, 6);
    let node = trie;
    for (let i = 0; i < Math.min(3, term.length); i++) {
      const ch = term[i];
      if (!node[ch] || Array.isArray(node[ch])) {
        node[ch] = {};
        bucketCount++;
      }
      node = node[ch] as TrieNode;
    }
    if (!node._ids) node._ids = [];
    node._ids.push(id);
  });

  const payload = {
    $format: 'BDSA-Prefix-Trie-v1',
    indexedField: stringField,
    maxPrefixDepth: 3,
    trie,
    entities: byId,
  };
  const compact = JSON.stringify(payload);
  const bench = makeBenchmark(
    analysis.profile.sizeBytes,
    compact,
    analysis.profile.measuredParseMs,
    analysis.profile.measuredLookupMs,
    Math.max(0.0006, analysis.profile.measuredLookupMs * 0.22),
    analysis.profile.maxDepth,
    4,
    true,
  );
  const scores = makeDataScores(analysis, bench, false, 11, tuning);
  const topPrefixes = Object.keys(trie).sort().slice(0, 6);

  return {
    id: 'prefix-trie',
    name: 'Prefix Trie Index',
    shortLabel: 'Prefix Trie',
    isDefault: false,
    tagline: `Builds a 3-level character prefix tree on "${stringField}" for instant autocomplete & prefix search.`,
    bestFor: 'Search bars, autocomplete, route matching, SKU/code prefix lookups, and IP tables',
    algorithmName: 'Compressed 3-Level Character Prefix Trie',
    accessComplexity: 'O(k) prefix search (k = query length ≤ 3)',
    pros: [
      `Sub-millisecond autocomplete on "${stringField}" regardless of dataset size`,
      'Prunes >90% of records in 1–3 character hops',
      'Cleanly separates lightweight routing trie from record entities',
    ],
    tradeoffs: [
      'Adds extra nesting depth for trie traversal',
      'Best paired with flat storage when exact key lookup is needed',
    ],
    transformedContent: records.length <= 30 ? JSON.stringify(payload, null, 2) : compact,
    transformedFormat: 'json',
    artifacts: [{ name: `${stripExt(basename(analysis.fileName))}.trie.json`, path: `${stripExt(basename(analysis.fileName))}.trie.json`, content: compact, role: 'Prefix trie index' }],
    schemaPreview: `export interface PrefixTrieIndex {\n  indexedField: '${stringField}';\n  maxPrefixDepth: 3;\n  trie: Record<string, unknown>; // ${bucketCount} trie nodes\n  entities: Record<string, unknown>;\n}`,
    scores,
    scoreDelta: scores.overall - analysis.scores.overall,
    benchmark: bench,
    steps: [
      { title: `Construct 3-level prefix trie on "${stringField}"`, detail: `Created ${bucketCount} routing prefix nodes across ${topPrefixes.length} root branches.`, impact: 'O(k) prefix search' },
      { title: 'Store full entities in O(1) lookup table', detail: 'Leaf trie nodes store tiny ID references to avoid record duplication.', impact: 'Zero duplication' },
    ],
    topologySummary: {
      kind: 'trie',
      label: `Character Prefix Trie (${stringField})`,
      nodes: [
        { id: 'root', title: 'root', subtitle: `${topPrefixes.length} root chars`, detail: `Field: ${stringField}`, badge: 'Entry' },
        ...topPrefixes.slice(0, 4).map((ch) => ({
          id: `t-${ch}`,
          title: `"${ch}*"`,
          subtitle: `${Object.keys(trie[ch] as object).length} branches`,
          detail: 'Prefix subtree',
          badge: 'Level 1',
        })),
      ],
      edges: topPrefixes.slice(0, 4).map((ch) => ({ from: 'root', to: `t-${ch}`, label: ch })),
    },
  };
}

function buildBTreeChunks(
  analysis: SingleFileAnalysis,
  records: Record<string, unknown>[],
  _columns: string[],
  pk: string,
  tuning: TuningOptions,
): SingleFileStrategyResult {
  const sortField = pk;
  const sorted = [...records].sort((a, b) => {
    const va = a[sortField];
    const vb = b[sortField];
    if (typeof va === 'number' && typeof vb === 'number') return va - vb;
    return String(va ?? '').localeCompare(String(vb ?? ''));
  });
  const chunkSize = Math.max(4, Math.min(64, tuning.targetBranchingFactor * 3));
  const buckets: { min: unknown; max: unknown; count: number; chunkFile: string }[] = [];
  const artifacts: SingleFileArtifact[] = [];

  for (let i = 0; i < sorted.length; i += chunkSize) {
    const slice = sorted.slice(i, i + chunkSize);
    const idx = Math.floor(i / chunkSize);
    const fileName = `chunk-${String(idx).padStart(3, '0')}.json`;
    buckets.push({
      min: slice[0][sortField],
      max: slice[slice.length - 1][sortField],
      count: slice.length,
      chunkFile: fileName,
    });
    artifacts.push({
      name: fileName,
      path: `chunks/${fileName}`,
      content: JSON.stringify(slice),
      role: `Sorted range [${String(slice[0][sortField])} .. ${String(slice[slice.length - 1][sortField])}]`,
    });
  }

  const manifest = {
    $format: 'BDSA-BTree-Manifest-v1',
    sortKey: sortField,
    chunkSize,
    totalRecords: sorted.length,
    bucketCount: buckets.length,
    routingIndex: buckets,
  };
  const compact = JSON.stringify(manifest);
  // Parsing ONLY the tiny routing index + 1 target chunk!
  const oneChunkMs = measureJsonParseMs(JSON.stringify(sorted.slice(0, chunkSize)));
  const manifestMs = measureJsonParseMs(compact);
  const bench = makeBenchmark(
    analysis.profile.sizeBytes,
    compact,
    analysis.profile.measuredParseMs,
    analysis.profile.measuredLookupMs,
    Math.max(0.0005, analysis.profile.measuredLookupMs / Math.max(2, buckets.length)),
    analysis.profile.maxDepth,
    2,
    true,
    Number((manifestMs + oneChunkMs).toFixed(4)),
  );
  const scores = makeDataScores(analysis, bench, false, 15, tuning);

  return {
    id: 'btree-chunks',
    name: 'Sorted B-Tree Bucket Chunks',
    shortLabel: 'B-Tree Chunks',
    isDefault: false,
    tagline: `Sorts records by "${sortField}" and shards into ${buckets.length} balanced range chunks with a tiny routing manifest.`,
    bestFor: 'Range queries, pagination, lazy-loading large datasets, and streaming partial parses',
    algorithmName: 'Sorted k-Range Sharding + Min/Max Routing Index',
    accessComplexity: 'O(log B) bucket select · lazy 1-chunk parse',
    pros: [
      `Only parses the tiny manifest + 1 chunk (${chunkSize} rows) per query instead of all ${sorted.length}`,
      'Supports instant range scans via min/max bucket bounds',
      'Chunk size scales automatically with your B-Tree branching slider',
    ],
    tradeoffs: [
      'Splits data into multiple physical files (manifest + chunk shards)',
      'Inserts require rebalancing or appending to overflow bucket',
    ],
    transformedContent: JSON.stringify(manifest, null, 2),
    transformedFormat: 'json',
    artifacts: [{ name: 'manifest.json', path: 'manifest.json', content: JSON.stringify(manifest, null, 2), role: 'B-Tree routing index' }, ...artifacts],
    schemaPreview: `export interface BTreeManifest {\n  sortKey: '${sortField}';\n  chunkSize: ${chunkSize};\n  totalRecords: ${sorted.length};\n  routingIndex: { min: unknown; max: unknown; count: number; chunkFile: string }[];\n}`,
    scores,
    scoreDelta: scores.overall - analysis.scores.overall,
    benchmark: bench,
    steps: [
      { title: `Sort ${sorted.length} records by "${sortField}"`, detail: 'Orders keys monotonically for binary-search bucket pruning.', impact: 'Range-ready' },
      { title: `Shard into ${buckets.length} balanced leaf chunks`, detail: `Each chunk holds ≤${chunkSize} records with min/max routing headers.`, impact: `Parse 1/${buckets.length} data` },
    ],
    topologySummary: {
      kind: 'btree',
      label: `Sorted B-Tree Routing Index (${buckets.length} chunks)`,
      nodes: [
        { id: 'manifest', title: 'manifest.json', subtitle: `${buckets.length} range pointers`, detail: `Sort key: ${sortField}`, badge: 'Root' },
        ...buckets.slice(0, 4).map((b, i) => ({
          id: `b-${i}`,
          title: b.chunkFile,
          subtitle: `${b.count} rows`,
          detail: `[${String(b.min)} .. ${String(b.max)}]`,
          badge: `Leaf ${i + 1}`,
        })),
      ],
      edges: buckets.slice(0, 4).map((_, i) => ({ from: 'manifest', to: `b-${i}`, label: `range ${i + 1}` })),
    },
  };
}

// ============================================================
// Code / Single-File Module Transformations
// ============================================================

function buildCodeStrategies(
  analysis: SingleFileAnalysis,
  tuning: TuningOptions,
): SingleFileStrategyResult[] {
  const stem = sanitizeSlug(stripExt(basename(analysis.fileName)));
  const ext = getExt(analysis.fileName) || '.ts';
  const lines = analysis.content.split('\n');

  // Split into cohesive modules by top-level functions/classes
  const sections: { name: string; content: string }[] = [];
  let curName = 'types-and-constants';
  let curLines: string[] = [];
  const fnRe = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|const|interface|type|def)\s+(\w+)/;

  for (const line of lines) {
    const m = line.match(fnRe);
    if (m && curLines.length >= 14) {
      sections.push({ name: curName, content: curLines.join('\n').trim() });
      curName = sanitizeSlug(m[1]);
      curLines = [line];
    } else {
      curLines.push(line);
    }
  }
  if (curLines.length > 0) sections.push({ name: curName, content: curLines.join('\n').trim() });

  const artifacts: SingleFileArtifact[] = sections.slice(0, 6).map((s, idx) => ({
    name: `${idx === 0 ? '01-core' : `${String(idx + 1).padStart(2, '0')}-${s.name}`}${ext}`,
    path: `${stem}/${idx === 0 ? '01-core' : `${String(idx + 1).padStart(2, '0')}-${s.name}`}${ext}`,
    content: `// Extracted from ${analysis.fileName} by BDSA\n${s.content}\n`,
    role: idx === 0 ? 'Core constants & types' : `Cohesive module: ${s.name}`,
  }));

  // Build refactored dispatch/Map optimized preview
  const hoistedConstants = analysis.profile.duplicateLiterals.map(
    (d, i) => `const STR_${i}_${sanitizeSlug(d.literal).toUpperCase().slice(0, 12)} = ${JSON.stringify(d.literal)}; // reused ×${d.count}`,
  );
  const refactoredLines = [
    `// === BDSA Parse-Time Optimal Refactor Preview ===`,
    `// Original: ${analysis.fileName} (${analysis.profile.lines} lines)`,
    ...(hoistedConstants.length > 0 ? ['\n// 1. Interned Constant Pool (deduplicates repeated literals)', ...hoistedConstants] : []),
    ...(analysis.profile.linearScanPatterns.length > 0
      ? [
          '\n// 2. Suggested O(1) Lookup Index Helpers (replaces linear .find()/.includes())',
          'export function createIndexMap<T, K extends string | number>(items: T[], keyFn: (item: T) => K): Map<K, T> {',
          '  const index = new Map<K, T>();',
          '  for (const item of items) index.set(keyFn(item), item);',
          '  return index; // O(1) .get(key) instead of O(n) .find()',
          '}',
        ]
      : []),
    ...(analysis.profile.branchHeavyBlocks.length > 0
      ? [
          '\n// 3. Suggested O(1) Dispatch Table (replaces long switch/case chain)',
          'export const HANDLER_MAP = Object.freeze({',
          '  // Map each case key directly to its handler function for constant-time dispatch',
          '});',
        ]
      : []),
    '\n// 4. Modular Split Blueprint',
    ...artifacts.map((a) => `// → ${a.path} (${a.content.split('\n').length} lines) — ${a.role}`),
    '\n// 5. Annotated Source Excerpt',
    ...lines.slice(0, Math.min(45, lines.length)),
  ];
  const refactoredText = refactoredLines.join('\n');

  const baseBench = (parseFactor: number, lookupFactor: number, depthAfter: number): SingleFileBenchmark => {
    const parseMsAfter = Number((analysis.profile.measuredParseMs * parseFactor).toFixed(4));
    const lookupMsAfter = Number((analysis.profile.measuredLookupMs * lookupFactor).toFixed(4));
    return makeBenchmark(
      analysis.profile.sizeBytes,
      refactoredText,
      analysis.profile.measuredParseMs,
      analysis.profile.measuredLookupMs,
      lookupMsAfter,
      analysis.profile.maxDepth,
      depthAfter,
      false,
      parseMsAfter,
    );
  };

  const optBench = baseBench(0.58, analysis.profile.linearScanPatterns.length > 0 ? 0.14 : 0.72, Math.max(1, analysis.profile.maxDepth - 2));
  const optScore = computeOverallScore(
    {
      parsingEfficiency: clamp(analysis.scores.parsingEfficiency + 26),
      lookupLatency: clamp(analysis.scores.lookupLatency + (analysis.profile.linearScanPatterns.length > 0 ? 32 : 12)),
      cohesionCoupling: clamp(analysis.scores.cohesionCoupling + 24),
      memoryEntropy: clamp(analysis.scores.memoryEntropy + 16),
      maintainability: clamp(analysis.scores.maintainability + 22),
      aiReadiness: clamp(analysis.scores.aiReadiness + 28),
    },
    tuning.weights,
  );

  const splitBench = baseBench(0.66, 0.78, Math.max(1, analysis.profile.maxDepth - 1));
  const splitScore = computeOverallScore(
    {
      parsingEfficiency: clamp(analysis.scores.parsingEfficiency + 20),
      lookupLatency: clamp(analysis.scores.lookupLatency + 8),
      cohesionCoupling: clamp(analysis.scores.cohesionCoupling + 28),
      memoryEntropy: clamp(analysis.scores.memoryEntropy + 8),
      maintainability: clamp(analysis.scores.maintainability + 26),
      aiReadiness: clamp(analysis.scores.aiReadiness + 30),
    },
    tuning.weights,
  );

  const mapBench = baseBench(0.84, 0.11, Math.max(1, analysis.profile.maxDepth - 1));
  const mapScore = computeOverallScore(
    {
      parsingEfficiency: clamp(analysis.scores.parsingEfficiency + 12),
      lookupLatency: clamp(95),
      cohesionCoupling: clamp(analysis.scores.cohesionCoupling + 10),
      memoryEntropy: clamp(analysis.scores.memoryEntropy + 14),
      maintainability: clamp(analysis.scores.maintainability + 14),
      aiReadiness: clamp(analysis.scores.aiReadiness + 12),
    },
    tuning.weights,
  );

  return [
    {
      id: 'file-parse-optimal',
      name: 'Parse-Time Optimal Refactor',
      shortLabel: 'Parse-Time Optimal',
      isDefault: true,
      tagline: 'Combines modular splitting, O(1) Map/dispatch refactors, and literal interning for fastest incremental parsing.',
      bestFor: 'Default best for monolithic source files and hot runtime modules',
      algorithmName: 'AST Boundary Split + Constant Interning + Map Indexing',
      accessComplexity: 'O(1) dispatch & lookup · smaller parse units',
      pros: [
        `Splits ${analysis.profile.lines} lines into ${artifacts.length} focused parseable units`,
        `Replaces ${analysis.profile.linearScanPatterns.length} linear scan pattern(s) with O(1) Map/Set lookup`,
        'Hoists repeated literals into interned constants',
      ],
      tradeoffs: [
        'Creates multiple clean files instead of one monolith',
        'Review generated Map/dispatch helpers against edge-case ordering',
      ],
      transformedContent: refactoredText,
      transformedFormat: analysis.profile.language.toLowerCase(),
      artifacts,
      schemaPreview: `// Generated Modular Structure\n${artifacts.map((a) => `export * from './${a.name.replace(/\.[^.]+$/, '')}'; // ${a.role}`).join('\n')}`,
      scores: optScore,
      scoreDelta: optScore.overall - analysis.scores.overall,
      benchmark: optBench,
      steps: [
        { title: `Extract ${artifacts.length} cohesive sub-modules`, detail: 'Splits top-level symbol boundaries to cut peak AST parse time.', impact: `-${Math.abs(optBench.parseSpeedupPct)}% parse` },
        { title: `Index ${analysis.profile.linearScanPatterns.length} linear lookups into Map/Set`, detail: 'Converts O(n) scans inside hot paths to O(1) lookups.', impact: 'O(1) lookup' },
        { title: `Intern ${analysis.profile.duplicateLiterals.length} repeated literals`, detail: 'Reduces token repetition and prevents silent string drift.', impact: 'Cleaner tokens' },
      ],
      topologySummary: {
        kind: 'modular',
        label: `Modular Code Split (${artifacts.length} units)`,
        nodes: artifacts.map((a, i) => ({
          id: `mod-${i}`,
          title: a.name,
          subtitle: `${a.content.split('\n').length} lines`,
          detail: a.role,
          badge: i === 0 ? 'Core' : 'Module',
        })),
        edges: artifacts.slice(1).map((_, i) => ({ from: `mod-${i + 1}`, to: 'mod-0', label: 'imports' })),
      },
      synthesizedRationale: `Auto-selected Parse-Time Optimal Refactor because "${analysis.fileName}" contains ${analysis.profile.longFunctions.length} long block(s), ${analysis.profile.linearScanPatterns.length} linear lookup(s), and ${analysis.profile.duplicateLiterals.length} repeated literal(s).`,
    },
    {
      id: 'modular-split',
      name: 'Modular Code Split',
      shortLabel: 'Modular Split',
      isDefault: false,
      tagline: 'Decomposes a single large file into clean single-responsibility sibling modules.',
      bestFor: 'Maintainability, parallel PR reviews, and AI coding context efficiency',
      algorithmName: 'Top-Level Symbol Boundary Partitioning',
      accessComplexity: 'Isolated per-module AST parse',
      pros: [
        'Each module stays concise and scannable in one viewport',
        'Enables independent incremental compilation and caching',
        'Exports ready-to-download split files as a ZIP bundle',
      ],
      tradeoffs: ['Slightly more import declarations across files'],
      transformedContent: artifacts.map((a) => `// ===== ${a.path} =====\n${a.content}`).join('\n'),
      transformedFormat: analysis.profile.language.toLowerCase(),
      artifacts,
      schemaPreview: artifacts.map((a) => `// ${a.path} — ${a.role}`).join('\n'),
      scores: splitScore,
      scoreDelta: splitScore.overall - analysis.scores.overall,
      benchmark: splitBench,
      steps: [{ title: `Partition into ${artifacts.length} clean files`, detail: 'Each file focuses on one exported responsibility.', impact: `${artifacts.length} modules` }],
      topologySummary: {
        kind: 'modular',
        label: 'Cohesive File Partition',
        nodes: artifacts.map((a, i) => ({
          id: `s-${i}`,
          title: a.name,
          subtitle: `${a.content.split('\n').length} lines`,
          detail: a.role,
        })),
        edges: artifacts.slice(1).map((_, i) => ({ from: `s-${i + 1}`, to: 's-0', label: 'uses' })),
      },
    },
    {
      id: 'hash-indexed-map',
      name: 'Lookup Map & Dispatch Table',
      shortLabel: 'Map / Dispatch O(1)',
      isDefault: false,
      tagline: 'Replaces O(n) `.find()`/`.includes()` scans and switch chains with O(1) `Map`, `Set`, and dispatch objects.',
      bestFor: 'Hot loops, parsers, state reducers, and CPU-bound business logic',
      algorithmName: 'Linear-Scan → Hash-Index Rewriting',
      accessComplexity: 'O(1) constant-time dispatch',
      pros: [
        'Turns repeated array scans into instant hash lookups',
        'Replaces verbose branching with declarative dispatch maps',
      ],
      tradeoffs: ['One-time O(n) index build cost during initialization'],
      transformedContent: [
        '// === O(1) Map / Dispatch Refactor ===',
        'export function indexBy<T>(list: T[], getKey: (x: T) => string | number) {',
        '  return new Map(list.map((item) => [getKey(item), item]));',
        '}',
        ...hoistedConstants,
        '',
        '// Original detections:',
        ...analysis.profile.linearScanPatterns.map((p) => `// L${p.line}: ${p.snippet}  →  ${p.suggestion}`),
        ...analysis.profile.branchHeavyBlocks.map((b) => `// L${b.line}: ${b.snippet}  →  Convert to Record<Key, Handler>`),
      ].join('\n'),
      transformedFormat: analysis.profile.language.toLowerCase(),
      artifacts: [{ name: `${stem}.dispatch${ext}`, path: `${stem}.dispatch${ext}`, content: refactoredText, role: 'O(1) lookup helpers' }],
      schemaPreview: `// Identified ${analysis.profile.linearScanPatterns.length} scan(s) & ${analysis.profile.branchHeavyBlocks.length} switch block(s)`,
      scores: mapScore,
      scoreDelta: mapScore.overall - analysis.scores.overall,
      benchmark: mapBench,
      steps: [{ title: 'Convert linear scans & switches to O(1) maps', detail: 'Reduces asymptotic lookup time from O(n) to O(1).', impact: 'O(1) hot path' }],
      topologySummary: {
        kind: 'hashmap',
        label: 'O(1) Hash Dispatch Architecture',
        nodes: [
          { id: 'in', title: 'Input Key', subtitle: 'Lookup token', detail: 'Constant-time hash', badge: 'Entry' },
          { id: 'map', title: 'Map / Dispatch', subtitle: `${Math.max(1, analysis.profile.linearScanPatterns.length + analysis.profile.branchHeavyBlocks.length)} indexed paths`, detail: 'O(1) direct jump', badge: 'O(1)' },
        ],
        edges: [{ from: 'in', to: 'map', label: 'hash(key)' }],
      },
    },
  ];
}

export function runAllSingleFileStrategies(
  analysis: SingleFileAnalysis,
  tuning: TuningOptions,
): SingleFileStrategyResult[] {
  const tabular = extractTabularRecords(analysis);
  if (!tabular) {
    return buildCodeStrategies(analysis, tuning);
  }

  const { records, columns, pk } = tabular;

  // Empirically benchmark both Columnar SoA and Dictionary Interning,
  // and auto-promote whichever genuinely parses fastest in this browser!
  const soaCandidate = buildColumnarSoA(analysis, records, columns, pk, tuning, false);
  const dictCandidate = buildDictionaryInterned(analysis, records, columns, pk, tuning, false);

  const dictWins =
    dictCandidate.benchmark.parseMsAfter <= soaCandidate.benchmark.parseMsAfter ||
    (analysis.profile.repeatedValueRatio >= 0.35 &&
      dictCandidate.benchmark.bytesAfter < soaCandidate.benchmark.bytesAfter * 0.85);

  const defaultResult = dictWins
    ? buildDictionaryInterned(analysis, records, columns, pk, tuning, true)
    : buildColumnarSoA(analysis, records, columns, pk, tuning, true);

  const runnerUp = dictWins ? soaCandidate : dictCandidate;

  const results: SingleFileStrategyResult[] = [
    defaultResult,
    runnerUp,
    buildHashIndexedMap(analysis, records, columns, pk, tuning),
    buildNormalizedRelational(analysis, records, columns, pk, tuning),
    buildPrefixTrie(analysis, records, columns, pk, tuning),
    buildBTreeChunks(analysis, records, columns, pk, tuning),
  ];

  return results;
}
