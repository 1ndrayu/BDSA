import type { ImportEdge, VirtualFile } from './types';
import { dirname, getExt, normalizePath, relativePath, stripExt } from './utils';

const RESOLVE_EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.css', '.json'];

/**
 * Resolves a module specifier relative to a source file against the virtual file index.
 */
export function resolveSpecifier(
  fromPath: string,
  specifier: string,
  fileSet: Set<string>,
): string | null {
  const clean = specifier.split('?')[0].split('#')[0];
  if (!clean) return null;

  // Python dot-relative imports
  if (fromPath.endsWith('.py') && !clean.startsWith('/')) {
    const baseDir = dirname(fromPath);
    if (clean.startsWith('.')) {
      const dots = clean.match(/^\.+/)?.[0].length ?? 0;
      let dirParts = baseDir ? baseDir.split('/') : [];
      for (let i = 1; i < dots; i++) dirParts.pop();
      const rest = clean.slice(dots).replace(/\./g, '/');
      const candidateBase = normalizePath([...dirParts, rest].filter(Boolean).join('/'));
      for (const candidate of [
        `${candidateBase}.py`,
        `${candidateBase}/__init__.py`,
      ]) {
        if (fileSet.has(candidate)) return candidate;
      }
      return null;
    }
    const asPath = clean.replace(/\./g, '/');
    for (const candidate of [`${asPath}.py`, `${asPath}/__init__.py`, `src/${asPath}.py`]) {
      if (fileSet.has(candidate)) return candidate;
    }
    return null;
  }

  // Alias paths like @/foo or ~/foo -> src/foo
  let candidateBase: string;
  if (clean.startsWith('@/') || clean.startsWith('~/')) {
    candidateBase = normalizePath(`src/${clean.slice(2)}`);
  } else if (clean.startsWith('.')) {
    candidateBase = normalizePath(`${dirname(fromPath)}/${clean}`);
  } else if (clean.startsWith('/')) {
    candidateBase = normalizePath(clean.slice(1));
  } else {
    // External package (ignore)
    return null;
  }

  for (const ext of RESOLVE_EXTS) {
    const direct = candidateBase + ext;
    if (fileSet.has(direct)) return direct;
  }
  for (const idx of ['index.ts', 'index.tsx', 'index.js', 'index.jsx', '__init__.py']) {
    const indexPath = candidateBase ? `${candidateBase}/${idx}` : idx;
    if (fileSet.has(indexPath)) return indexPath;
  }
  return null;
}

/**
 * Extracts real import / require / export-from / CSS @import / Python import edges
 * across all files in the repository.
 */
export function extractImportEdges(files: VirtualFile[]): ImportEdge[] {
  const fileSet = new Set(files.map((f) => normalizePath(f.path)));
  const edges: ImportEdge[] = [];
  const seen = new Set<string>();

  const pushEdge = (
    from: string,
    specifier: string,
    kind: ImportEdge['kind'],
    line: number,
  ) => {
    const target = resolveSpecifier(from, specifier, fileSet);
    if (!target || target === from) return;
    const key = `${from}->${target}:${specifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to: target, specifier, kind, line });
  };

  for (const file of files) {
    if (file.isBinaryPlaceholder) continue;
    const norm = normalizePath(file.path);
    const lines = file.content.split('\n');

    if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(file.ext)) {
      const esImport = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
      const reqRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      const dynRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

      lines.forEach((lineText, idx) => {
        const trimmed = lineText.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        for (const m of lineText.matchAll(esImport)) {
          const kind: ImportEdge['kind'] = trimmed.startsWith('export') ? 'export' : 'import';
          pushEdge(norm, m[1], kind, idx + 1);
        }
        for (const m of lineText.matchAll(reqRe)) {
          pushEdge(norm, m[1], 'require', idx + 1);
        }
        for (const m of lineText.matchAll(dynRe)) {
          pushEdge(norm, m[1], 'dynamic', idx + 1);
        }
      });
    } else if (file.ext === '.py') {
      lines.forEach((lineText, idx) => {
        const trimmed = lineText.trim();
        if (trimmed.startsWith('#')) return;
        const fromMatch = trimmed.match(/^from\s+(\.*[\w.]*)\s+import\s+/);
        if (fromMatch) {
          pushEdge(norm, fromMatch[1], 'python', idx + 1);
          return;
        }
        const impMatch = trimmed.match(/^import\s+([\w.]+)/);
        if (impMatch) {
          pushEdge(norm, impMatch[1], 'python', idx + 1);
        }
      });
    } else if (['.css', '.scss', '.sass'].includes(file.ext)) {
      const cssImp = /@import\s+(?:url\()?['"]([^'"]+)['"]\)?/g;
      lines.forEach((lineText, idx) => {
        for (const m of lineText.matchAll(cssImp)) {
          pushEdge(norm, m[1], 'style', idx + 1);
        }
      });
    }
  }

  return edges;
}

/**
 * Rewrites import specifiers in a moved file according to old->new path mapping.
 * Also optionally bypasses barrel files if barrelTargets maps barrelPath -> symbol/target file.
 */
export function rewriteFileImports(
  oldFromPath: string,
  newFromPath: string,
  content: string,
  pathMap: Map<string, string>,
  fileSet: Set<string>,
): { content: string; rewrittenCount: number } {
  const ext = getExt(oldFromPath);
  if (ext === '.py') {
    let rewrittenCount = 0;
    const toPyModule = (fromFile: string, targetFile: string): string => {
      const fromDir = dirname(fromFile).split('/').filter(Boolean);
      const targetNoExt = stripExt(targetFile).replace(/\/__init__$/, '');
      const targetParts = targetNoExt.split('/').filter(Boolean);
      let common = 0;
      while (common < fromDir.length && common < targetParts.length && fromDir[common] === targetParts[common]) {
        common++;
      }
      const ups = fromDir.length - common;
      const dots = '.'.repeat(ups + 1);
      const rest = targetParts.slice(common).join('.');
      return `${dots}${rest}`;
    };
    const rewritePySpec = (spec: string): string => {
      const oldTarget = resolveSpecifier(oldFromPath, spec, fileSet);
      if (!oldTarget) return spec;
      const newTarget = pathMap.get(oldTarget) ?? oldTarget;
      const nextSpec = toPyModule(newFromPath, newTarget);
      if (nextSpec !== spec) {
        rewrittenCount++;
        return nextSpec;
      }
      return spec;
    };
    let updatedPy = content.replace(
      /^(from\s+)(\.*[\w.]+)(\s+import\s+)/gm,
      (_m, pre: string, spec: string, post: string) => `${pre}${rewritePySpec(spec)}${post}`,
    );
    return { content: updatedPy, rewrittenCount };
  }

  if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.scss'].includes(ext)) {
    return { content, rewrittenCount: 0 };
  }

  let rewrittenCount = 0;

  const replaceSpecifier = (spec: string): string => {
    const oldTarget = resolveSpecifier(oldFromPath, spec, fileSet);
    if (!oldTarget) return spec;
    const newTarget = pathMap.get(oldTarget) ?? oldTarget;
    let rel = relativePath(newFromPath, newTarget);
    // Preserve extensionless style for JS/TS imports unless original had an extension
    const origHasExt = /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(spec);
    if (
      !origHasExt &&
      /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(rel) &&
      !['.css', '.scss'].includes(ext)
    ) {
      rel = stripExt(rel);
      if (rel.endsWith('/index')) rel = rel.slice(0, -'/index'.length) || '.';
    }
    if (rel !== spec) {
      rewrittenCount++;
      return rel;
    }
    return spec;
  };

  let updated = content.replace(
    /((?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,]+?\s+from\s+)?['"])([^'"]+)(['"])/g,
    (_m, pre: string, spec: string, post: string) => `${pre}${replaceSpecifier(spec)}${post}`,
  );
  updated = updated.replace(
    /(require\s*\(\s*['"])([^'"]+)(['"]\s*\))/g,
    (_m, pre: string, spec: string, post: string) => `${pre}${replaceSpecifier(spec)}${post}`,
  );
  updated = updated.replace(
    /(import\s*\(\s*['"])([^'"]+)(['"]\s*\))/g,
    (_m, pre: string, spec: string, post: string) => `${pre}${replaceSpecifier(spec)}${post}`,
  );

  if (['.css', '.scss'].includes(ext)) {
    updated = updated.replace(
      /(@import\s+(?:url\()?['"])([^'"]+)(['"]\)?)/g,
      (_m, pre: string, spec: string, post: string) => `${pre}${replaceSpecifier(spec)}${post}`,
    );
  }

  return { content: updated, rewrittenCount };
}

/**
 * Estimates code complexity, max nesting depth, function count, and export count.
 */
export function analyzeCodeMetrics(content: string, ext: string): {
  complexity: number;
  nestingDepth: number;
  functionsCount: number;
  exportsCount: number;
} {
  if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java'].includes(ext)) {
    return { complexity: 1, nestingDepth: 0, functionsCount: 0, exportsCount: 0 };
  }

  const branchMatches = content.match(/\b(if|else\s+if|for|while|case|catch|elif|except)\b|&&|\|\||\?/g);
  const complexity = 1 + (branchMatches ? branchMatches.length : 0);

  let nestingDepth = 0;
  if (ext === '.py') {
    for (const line of content.split('\n')) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
      nestingDepth = Math.max(nestingDepth, Math.floor(indent / 4));
    }
  } else {
    let cur = 0;
    for (let i = 0; i < content.length; i++) {
      const ch = content[i];
      if (ch === '{') {
        cur++;
        if (cur > nestingDepth) nestingDepth = cur;
      } else if (ch === '}') {
        cur = Math.max(0, cur - 1);
      }
    }
  }

  const fnMatches =
    content.match(/\b(function\s+\w+|def\s+\w+|class\s+\w+|const\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/g) ?? [];
  const expMatches =
    content.match(/^\s*export\s+(?:default\s+|async\s+)?(?:function|class|const|let|type|interface|enum|\{)/gm) ?? [];

  return {
    complexity,
    nestingDepth: Math.min(nestingDepth, 20),
    functionsCount: fnMatches.length,
    exportsCount: expMatches.length,
  };
}
