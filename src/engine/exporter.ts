import JSZip from 'jszip';
import type {
  RepoAnalysis,
  RepoStrategyResult,
  SingleFileAnalysis,
  SingleFileStrategyResult,
} from './types';
import { dirname, formatBytes, formatMs, sanitizeSlug, stripExt } from './utils';

// Minimal typing for the browser File System Access API (Chrome/Edge/Chromium)
interface FsWritable {
  write: (data: string | Blob) => Promise<void>;
  close: () => Promise<void>;
}
interface FsFileHandle {
  createWritable: () => Promise<FsWritable>;
}
interface FsDirHandle {
  name: string;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FsDirHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
}
type WindowWithFsAccess = Window & {
  showDirectoryPicker?: (options?: { mode?: 'readwrite' | 'read' }) => Promise<FsDirHandle>;
  showSaveFilePicker?: (options?: { suggestedName?: string }) => Promise<FsFileHandle>;
};

export interface CopyResult {
  status: 'written' | 'downloaded' | 'cancelled';
  targetName: string;
  fileCount: number;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as WindowWithFsAccess).showDirectoryPicker === 'function';
}

export function generateAsciiTree(paths: string[]): string {
  interface Node {
    children: Map<string, Node>;
  }
  const root: Node = { children: new Map() };
  for (const raw of [...paths].sort()) {
    const parts = raw.split('/').filter(Boolean);
    let cur = root;
    for (const part of parts) {
      let next = cur.children.get(part);
      if (!next) {
        next = { children: new Map() };
        cur.children.set(part, next);
      }
      cur = next;
    }
  }

  const lines: string[] = ['.'];
  const render = (node: Node, prefix: string) => {
    const entries = [...node.children.entries()].sort(([nameA, a], [nameB, b]) => {
      const dirA = a.children.size > 0;
      const dirB = b.children.size > 0;
      if (dirA !== dirB) return dirA ? -1 : 1;
      return nameA.localeCompare(nameB);
    });
    entries.forEach(([name, child], idx) => {
      const last = idx === entries.length - 1;
      const branch = last ? '└── ' : '├── ';
      const isDir = child.children.size > 0;
      lines.push(`${prefix}${branch}${name}${isDir ? '/' : ''}`);
      if (isDir) {
        render(child, prefix + (last ? '    ' : '│   '));
      }
    });
  };
  render(root, '');
  return lines.join('\n');
}

export function generateRepoArchitecture(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): string {
  const tree = generateAsciiTree(strategy.restructuredFiles.map((f) => f.path));

  // Summarize directory roles from move actions
  const groupStats = new Map<string, { dir: string; files: number; reason: string }>();
  for (const f of strategy.restructuredFiles) {
    const dir = dirname(f.path) || '.';
    const existing = groupStats.get(dir);
    if (existing) {
      existing.files++;
    } else {
      const mv = strategy.moves.find((m) => m.to === f.path);
      groupStats.set(dir, {
        dir,
        files: 1,
        reason: mv?.reason ?? 'Retained module',
      });
    }
  }

  const changed = strategy.moves.filter((m) => m.action !== 'keep');
  const lines = [
    `# Architecture — ${analysis.name}`,
    ``,
    `Target layout: **${strategy.name}**${strategy.isDefault ? ' (default parse-optimal)' : ''}`,
    `Algorithm: ${strategy.algorithmName}`,
    `Complexity: ${strategy.complexityClass}`,
    ``,
    `## Target Score`,
    ``,
    `| Metric | Before | After | Delta |`,
    `| --- | ---: | ---: | ---: |`,
    `| Score | ${analysis.scores.overall}/100 (${analysis.scores.grade}) | ${strategy.scores.overall}/100 (${strategy.scores.grade}) | ${strategy.scoreDelta >= 0 ? '+' : ''}${strategy.scoreDelta} |`,
    `| Parse Time | ${formatMs(analysis.metrics.estimatedParseMs)} | ${formatMs(strategy.restructuredMetrics.estimatedParseMs)} | ${strategy.parseTimeSavedPct >= 0 ? '−' : '+'}${Math.abs(strategy.parseTimeSavedPct)}% |`,
    `| Max Depth | ${analysis.metrics.maxDepth} | ${strategy.restructuredMetrics.maxDepth} | ${strategy.depthDelta} |`,
    `| Avg Lookup Hops | ${analysis.metrics.estimatedLookupHops} | ${strategy.restructuredMetrics.estimatedLookupHops} | ${strategy.lookupHopsDelta} |`,
    `| Barrels | ${analysis.metrics.barrelFiles.length} | ${strategy.restructuredMetrics.barrelFiles.length} | −${strategy.barrelFilesEliminated} |`,
    `| Rewritten Imports | — | ${strategy.rewrittenImportCount} | Auto-updated |`,
    ``,
    `## Directory Tree`,
    ``,
    '```text',
    tree,
    '```',
    ``,
    `## Directory Roles`,
    ``,
    `| Directory | Files | Purpose |`,
    `| --- | ---: | --- |`,
    ...[...groupStats.values()]
      .sort((a, b) => a.dir.localeCompare(b.dir))
      .map((g) => `| \`${g.dir}\` | ${g.files} | ${g.reason} |`),
    ``,
    `## Migration Checklist (${changed.length} changes)`,
    ``,
    ...strategy.steps.map((s) => `- [ ] **${s.title}** — ${s.detail} (${s.impact})`),
    ...(strategy.barrelFilesEliminated > 0
      ? [`- [ ] Confirm removed barrel imports resolve directly to leaf files.`]
      : []),
    `- [ ] Run project build and test suite on the copied folder before replacing the original.`,
    ``,
    `_Generated by BDSA._`,
  ];
  return lines.join('\n');
}

export function generateSingleFileArchitecture(
  analysis: SingleFileAnalysis,
  strategy: SingleFileStrategyResult,
): string {
  const b = strategy.benchmark;
  const tree = generateAsciiTree(
    strategy.artifacts.length > 0
      ? strategy.artifacts.map((a) => a.path)
      : [`${stripExt(analysis.fileName)}.${strategy.id}.${strategy.transformedFormat}`],
  );
  return [
    `# Architecture — ${analysis.fileName}`,
    ``,
    `Target structure: **${strategy.name}**${strategy.isDefault ? ' (default parse-optimal)' : ''}`,
    `Algorithm: ${strategy.algorithmName}`,
    `Access: ${strategy.accessComplexity}`,
    ``,
    `## Target Score`,
    ``,
    `| Metric | Before | After | Delta |`,
    `| --- | ---: | ---: | ---: |`,
    `| Score | ${analysis.scores.overall}/100 (${analysis.scores.grade}) | ${strategy.scores.overall}/100 (${strategy.scores.grade}) | ${strategy.scoreDelta >= 0 ? '+' : ''}${strategy.scoreDelta} |`,
    `| Parse Time | ${formatMs(b.parseMsBefore)} | ${formatMs(b.parseMsAfter)} | ${b.parseSpeedupPct >= 0 ? '−' : '+'}${Math.abs(b.parseSpeedupPct)}% |`,
    `| Lookup Time | ${formatMs(b.lookupMsBefore)} | ${formatMs(b.lookupMsAfter)} | ${b.lookupSpeedupPct >= 0 ? '−' : '+'}${Math.abs(b.lookupSpeedupPct)}% |`,
    `| Size | ${formatBytes(b.bytesBefore)} | ${formatBytes(b.bytesAfter)} | ${b.bytesDeltaPct <= 0 ? '' : '+'}${b.bytesDeltaPct}% |`,
    `| Depth | ${b.depthBefore} | ${b.depthAfter} | ${b.depthAfter - b.depthBefore} |`,
    ``,
    `## Output Structure`,
    ``,
    '```text',
    tree,
    '```',
    ``,
    ...(strategy.artifacts.length > 0
      ? [
          `## Artifacts`,
          ``,
          `| File | Role |`,
          `| --- | --- |`,
          ...strategy.artifacts.map((a) => `| \`${a.path}\` | ${a.role} |`),
          ``,
        ]
      : []),
    `## Schema Contract`,
    ``,
    '```ts',
    strategy.schemaPreview,
    '```',
    ``,
    `_Generated by BDSA._`,
  ].join('\n');
}

export function generateRepoMigrationReport(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): string {
  const lines = [
    `# BDSA Restructuring Report — ${analysis.name}`,
    ``,
    `> **Strategy Applied:** ${strategy.name}${strategy.isDefault ? ' *(Default Parse-Time Optimal)*' : ''}`,
    `> **Algorithm:** ${strategy.algorithmName}`,
    `> **Complexity Class:** ${strategy.complexityClass}`,
    ``,
    `## Impact Summary`,
    ``,
    `| Metric | Before | After | Delta |`,
    `| --- | ---: | ---: | ---: |`,
    `| Architecture Score | ${analysis.scores.overall}/100 (${analysis.scores.grade}) | ${strategy.scores.overall}/100 (${strategy.scores.grade}) | ${strategy.scoreDelta >= 0 ? '+' : ''}${strategy.scoreDelta} |`,
    `| Est. Parse Time | ${formatMs(analysis.metrics.estimatedParseMs)} | ${formatMs(strategy.restructuredMetrics.estimatedParseMs)} | ${strategy.parseTimeSavedPct >= 0 ? '-' : '+'}${Math.abs(strategy.parseTimeSavedPct)}% |`,
    `| Max Depth | ${analysis.metrics.maxDepth} | ${strategy.restructuredMetrics.maxDepth} | ${strategy.depthDelta} |`,
    `| Avg Lookup Hops | ${analysis.metrics.estimatedLookupHops} | ${strategy.restructuredMetrics.estimatedLookupHops} | ${strategy.lookupHopsDelta} |`,
    `| Barrel Files | ${analysis.metrics.barrelFiles.length} | ${strategy.restructuredMetrics.barrelFiles.length} | -${strategy.barrelFilesEliminated} |`,
    `| Rewritten Imports | — | ${strategy.rewrittenImportCount} | Auto-updated |`,
    ``,
    `## Detected Bottlenecks`,
    ...analysis.bottlenecks.map(
      (b) => `- **[${b.severity.toUpperCase()}] ${b.title}** — ${b.description} *(Impact: ~${b.impactMs} ms)*`,
    ),
    ``,
    `## File Move Plan (${strategy.moves.filter((m) => m.action !== 'keep').length} changes)`,
    ``,
    `| Action | From | To | Rewritten Imports | Reason |`,
    `| --- | --- | --- | ---: | --- |`,
    ...strategy.moves
      .filter((m) => m.action !== 'keep')
      .map((m) => `| \`${m.action}\` | \`${m.from}\` | \`${m.to}\` | ${m.rewrittenImports} | ${m.reason} |`),
    ``,
    `_Generated by BDSA._`,
  ];
  return lines.join('\n');
}

export function generateApplyScript(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): string {
  const folderSlug = `${sanitizeSlug(analysis.name)}-${strategy.id}`;
  const moves = strategy.moves
    .filter((m) => m.action === 'move' || m.action === 'keep')
    .map((m) => ({ from: m.from, to: m.to }));

  return `#!/usr/bin/env node
/**
 * BDSA Safe Copy & Restructure Script
 * Project:  ${analysis.name}
 * Strategy: ${strategy.name} (target score: ${strategy.scores.overall}/100)
 *
 * By default this creates a COPY and leaves your original folder untouched.
 *
 * Dry run:  node apply-restructure.mjs --dry-run
 * Copy to:  node apply-restructure.mjs ./source-dir ./${folderSlug}
 * In-place: node apply-restructure.mjs --in-place
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const IN_PLACE = args.includes('--in-place');
const positional = args.filter((a) => !a.startsWith('--'));
const SRC_DIR = path.resolve(positional[0] ?? '.');
const DEST_DIR = IN_PLACE ? SRC_DIR : path.resolve(positional[1] ?? './${folderSlug}');

const FILES = ${JSON.stringify(moves, null, 2)};

for (const { from, to } of FILES) {
  const srcPath = path.join(SRC_DIR, from);
  const dstPath = path.join(DEST_DIR, to);
  if (!fs.existsSync(srcPath)) {
    console.warn('[skip] missing:', from);
    continue;
  }
  const verb = IN_PLACE ? 'move' : 'copy';
  console.log(\`\${DRY_RUN ? '[dry-run]' : \`[\${verb}]\`} \${from} -> \${to}\`);
  if (!DRY_RUN) {
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    if (IN_PLACE) {
      if (srcPath !== dstPath) fs.renameSync(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

console.log(
  DRY_RUN
    ? 'Dry run complete. Re-run without --dry-run to execute.'
    : \`Done -> \${DEST_DIR}. Verify imports and run your test suite.\`,
);
`;
}

export function generateRepoAiPrompt(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): string {
  return `You are a Principal Software Architect. Refactor the repository "${analysis.name}" using the **${strategy.name}** data structure (${strategy.algorithmName}).

Current score: ${analysis.scores.overall}/100 (est. parse ${formatMs(analysis.metrics.estimatedParseMs)}, depth ${analysis.metrics.maxDepth}, ${analysis.metrics.cycleCount} circular cycles, ${analysis.metrics.barrelFiles.length} barrel files).
Target score: ${strategy.scores.overall}/100 (est. parse ${formatMs(strategy.restructuredMetrics.estimatedParseMs)}, depth ${strategy.restructuredMetrics.maxDepth}).

Top bottlenecks:
${analysis.bottlenecks.map((b) => `- ${b.title}: ${b.recommendation}`).join('\n')}

Target file layout:
${strategy.moves.filter((m) => m.action !== 'keep').slice(0, 40).map((m) => `- ${m.action.toUpperCase()}: ${m.from} -> ${m.to}`).join('\n')}

Preserve all runtime behavior, rewrite relative imports cleanly, remove barrel re-export bloat, and confirm zero circular dependencies.`;
}

async function writeNestedFile(root: FsDirHandle, relativePath: string, content: string): Promise<void> {
  const parts = relativePath.split('/').filter(Boolean);
  let dir = root;
  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i], { create: true });
  }
  const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

function buildRepoOutputFiles(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): { path: string; content: string }[] {
  return [
    ...strategy.restructuredFiles
      .filter((f) => !f.isBinaryPlaceholder)
      .map((f) => ({ path: f.path, content: f.content })),
    { path: 'ARCHITECTURE.md', content: generateRepoArchitecture(analysis, strategy) },
    { path: 'BDSA_MIGRATION_REPORT.md', content: generateRepoMigrationReport(analysis, strategy) },
    { path: 'bdsa-move-manifest.json', content: JSON.stringify(strategy.moves, null, 2) },
    { path: 'apply-restructure.mjs', content: generateApplyScript(analysis, strategy) },
  ];
}

/**
 * Creates a brand-new folder copy on disk via the File System Access API
 * (leaving the original folder untouched). Falls back to .zip download on
 * browsers without directory-picker support.
 */
export async function createRepoCopy(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): Promise<CopyResult> {
  const folderName = `${sanitizeSlug(analysis.name)}-${strategy.id}`;
  const files = buildRepoOutputFiles(analysis, strategy);
  const picker = (window as WindowWithFsAccess).showDirectoryPicker;

  if (!picker) {
    await downloadRepoZip(analysis, strategy);
    return { status: 'downloaded', targetName: `${folderName}.zip`, fileCount: files.length };
  }

  try {
    const parent = await picker({ mode: 'readwrite' });
    const targetDir = await parent.getDirectoryHandle(folderName, { create: true });
    for (const file of files) {
      await writeNestedFile(targetDir, file.path, file.content);
    }
    return { status: 'written', targetName: `${parent.name}/${folderName}`, fileCount: files.length };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled', targetName: folderName, fileCount: 0 };
    }
    throw err;
  }
}

/**
 * Saves a restructured copy of a single file (or folder of split tables/chunks/modules)
 * directly to disk via File System Access API, falling back to browser download.
 */
export async function createSingleFileCopy(
  analysis: SingleFileAnalysis,
  strategy: SingleFileStrategyResult,
): Promise<CopyResult> {
  const baseSlug = sanitizeSlug(stripExt(analysis.fileName));
  const fsWin = window as WindowWithFsAccess;

  // Multi-artifact output (normalized tables, B-Tree chunks, modular code split) -> create folder copy
  if (strategy.artifacts.length > 1) {
    const folderName = `${baseSlug}-${strategy.id}`;
    const files = [
      ...strategy.artifacts.map((a) => ({ path: a.path, content: a.content })),
      { path: 'schema.d.ts', content: strategy.schemaPreview },
      { path: 'ARCHITECTURE.md', content: generateSingleFileArchitecture(analysis, strategy) },
    ];
    if (!fsWin.showDirectoryPicker) {
      await downloadSingleFileBundle(analysis, strategy);
      return { status: 'downloaded', targetName: `${folderName}.zip`, fileCount: files.length };
    }
    try {
      const parent = await fsWin.showDirectoryPicker({ mode: 'readwrite' });
      const targetDir = await parent.getDirectoryHandle(folderName, { create: true });
      for (const f of files) {
        await writeNestedFile(targetDir, f.path, f.content);
      }
      return { status: 'written', targetName: `${parent.name}/${folderName}`, fileCount: files.length };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'cancelled', targetName: folderName, fileCount: 0 };
      }
      throw err;
    }
  }

  // Single-file output -> save directly via Save File Picker when supported
  const art = strategy.artifacts[0];
  const content = art ? art.content : strategy.transformedContent;
  const suggestedName = art ? art.name : `${baseSlug}.${strategy.id}.${strategy.transformedFormat}`;

  if (!fsWin.showSaveFilePicker) {
    triggerDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), suggestedName);
    return { status: 'downloaded', targetName: suggestedName, fileCount: 1 };
  }
  try {
    const handle = await fsWin.showSaveFilePicker({ suggestedName });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return { status: 'written', targetName: suggestedName, fileCount: 1 };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled', targetName: suggestedName, fileCount: 0 };
    }
    throw err;
  }
}

export async function downloadRepoZip(
  analysis: RepoAnalysis,
  strategy: RepoStrategyResult,
): Promise<void> {
  const zip = new JSZip();
  for (const file of buildRepoOutputFiles(analysis, strategy)) {
    zip.file(file.path, file.content);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `${sanitizeSlug(analysis.name)}-${strategy.id}.zip`);
}

export async function downloadSingleFileBundle(
  analysis: SingleFileAnalysis,
  strategy: SingleFileStrategyResult,
): Promise<void> {
  if (strategy.artifacts.length <= 1) {
    const art = strategy.artifacts[0];
    const content = art ? art.content : strategy.transformedContent;
    const fileName = art ? art.name : `${stripExt(analysis.fileName)}.${strategy.id}.${strategy.transformedFormat}`;
    triggerDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), fileName);
    return;
  }
  const zip = new JSZip();
  for (const art of strategy.artifacts) {
    zip.file(art.path, art.content);
  }
  zip.file('schema.d.ts', strategy.schemaPreview);
  zip.file('ARCHITECTURE.md', generateSingleFileArchitecture(analysis, strategy));
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `${sanitizeSlug(stripExt(analysis.fileName))}-${strategy.id}.zip`);
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
