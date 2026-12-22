import JSZip from 'jszip';
import type { VirtualFile } from './types';
import {
  byteSize,
  detectCategory,
  detectLanguage,
  getExt,
  isBarrelFile,
  normalizePath,
} from './utils';

const IGNORED_PATH_RE =
  /(^|\/)(node_modules|\.git|dist|build|coverage|\.next|\.nuxt|\.cache|__pycache__|\.venv|venv|\.DS_Store)(\/|$)/;

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2',
  '.ttf', '.eot', '.otf', '.mp4', '.mp3', '.wav', '.pdf', '.zip', '.tar', '.gz',
]);

function stripCommonRoot(paths: string[]): string[] {
  if (paths.length <= 1) return paths;
  const split = paths.map((p) => p.split('/'));
  const first = split[0][0];
  if (split.every((s) => s.length > 1 && s[0] === first)) {
    return split.map((s) => s.slice(1).join('/'));
  }
  return paths;
}

function makeVirtualFile(path: string, content: string, isBinaryPlaceholder = false): VirtualFile {
  const norm = normalizePath(path);
  return {
    path: norm,
    content,
    sizeBytes: isBinaryPlaceholder ? Math.max(content.length, 4096) : byteSize(content),
    lines: isBinaryPlaceholder ? 0 : content.split('\n').length,
    ext: getExt(norm),
    language: detectLanguage(norm),
    category: detectCategory(norm, content),
    isBarrel: isBinaryPlaceholder ? false : isBarrelFile(norm, content),
    isBinaryPlaceholder,
  };
}

export async function ingestFileList(fileList: FileList | File[]): Promise<{
  name: string;
  files: VirtualFile[];
}> {
  const arr = Array.from(fileList);
  // Check if user dropped a single .zip archive
  if (arr.length === 1 && arr[0].name.toLowerCase().endsWith('.zip')) {
    return ingestZipFile(arr[0]);
  }

  const kept = arr.filter((f) => {
    const raw = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    return !IGNORED_PATH_RE.test(normalizePath(raw)) && f.size <= 1_500_000;
  });

  const limited = kept.slice(0, 260);
  const rawPaths = limited.map((f) =>
    normalizePath((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name),
  );
  const stripped = stripCommonRoot(rawPaths);

  const firstRel = rawPaths[0] ?? 'uploaded-project';
  const name = firstRel.includes('/') ? firstRel.split('/')[0] : limited.length === 1 ? limited[0].name : 'uploaded-project';

  const files: VirtualFile[] = [];
  for (let i = 0; i < limited.length; i++) {
    const file = limited[i];
    const path = stripped[i] || file.name;
    const ext = getExt(path);
    if (BINARY_EXTS.has(ext)) {
      files.push(makeVirtualFile(path, '', true));
    } else {
      const content = await file.text();
      files.push(makeVirtualFile(path, content, false));
    }
  }
  return { name, files };
}

export async function ingestZipFile(zipFile: File): Promise<{ name: string; files: VirtualFile[] }> {
  const buf = await zipFile.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const entries = Object.values(zip.files).filter(
    (entry) => !entry.dir && !IGNORED_PATH_RE.test(normalizePath(entry.name)),
  );
  const limited = entries.slice(0, 260);
  const rawPaths = limited.map((e) => normalizePath(e.name));
  const stripped = stripCommonRoot(rawPaths);

  const files: VirtualFile[] = [];
  for (let i = 0; i < limited.length; i++) {
    const entry = limited[i];
    const path = stripped[i];
    const ext = getExt(path);
    if (BINARY_EXTS.has(ext)) {
      files.push(makeVirtualFile(path, '', true));
    } else {
      const text = await entry.async('string');
      if (text.length <= 800_000) {
        files.push(makeVirtualFile(path, text, false));
      }
    }
  }
  return {
    name: zipFile.name.replace(/\.zip$/i, ''),
    files,
  };
}

/**
 * Loads a public GitHub repository's file tree & samples key source contents via GitHub REST API.
 */
export async function ingestGithubRepo(urlOrSlug: string): Promise<{
  name: string;
  files: VirtualFile[];
  source: string;
}> {
  const cleaned = urlOrSlug
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const parts = cleaned.split('/');
  if (parts.length < 2) {
    throw new Error('Enter a GitHub URL or owner/repo slug (e.g. facebook/react).');
  }
  const owner = parts[0];
  const repo = parts[1];

  const metaRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
  if (!metaRes.ok) {
    throw new Error(`Could not load GitHub repo "${owner}/${repo}" (${metaRes.status}). Public repos only.`);
  }
  const meta = (await metaRes.json()) as { default_branch?: string };
  const branch = meta.default_branch || 'main';

  const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`);
  if (!treeRes.ok) {
    throw new Error(`GitHub tree request failed (${treeRes.status}). Rate limit may be reached.`);
  }
  const treeData = (await treeRes.json()) as {
    tree: { path: string; type: string; size?: number }[];
  };

  const blobs = treeData.tree
    .filter((t) => t.type === 'blob' && !IGNORED_PATH_RE.test(t.path))
    .slice(0, 120);

  // Fetch content for up to 24 code files so real import graph analysis works immediately
  const codeBlobs = blobs
    .filter((b) => /\.(ts|tsx|js|jsx|py|json|css)$/.test(b.path) && (b.size ?? 0) < 60_000)
    .slice(0, 24);
  const contentMap = new Map<string, string>();
  await Promise.all(
    codeBlobs.map(async (b) => {
      try {
        const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${b.path}`);
        if (res.ok) contentMap.set(b.path, await res.text());
      } catch {
        // Ignore individual raw fetch failures
      }
    }),
  );

  const files: VirtualFile[] = blobs.map((b) => {
    const ext = getExt(b.path);
    const fetched = contentMap.get(b.path);
    if (fetched !== undefined) {
      return makeVirtualFile(b.path, fetched, false);
    }
    const stub = BINARY_EXTS.has(ext) ? '' : `// ${b.path} (${b.size ?? 0} bytes)`;
    const vf = makeVirtualFile(b.path, stub, BINARY_EXTS.has(ext));
    vf.sizeBytes = b.size ?? vf.sizeBytes;
    return vf;
  });

  return {
    name: `${owner}/${repo}`,
    files,
    source: `github:${owner}/${repo}@${branch}`,
  };
}
