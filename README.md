# BDSA

**Best Data Structure Architect** — a local-first web tool that scans code repositories or single files, scores structural and parsing efficiency, applies the lowest parse-time layout by default, and lets you compare alternative data-structuring strategies live.

Everything runs in your browser. No uploads leave your machine (except when explicitly fetching a public GitHub repository).

---

## Features

- **Whole-project or single-file scope**
  - Upload a folder, `.zip` archive, multiple files, or a single file.
  - Paste JSON, CSV, or source code directly.
  - Fetch public repositories from GitHub (`owner/repo` or URL).
  - Click **Inspect** on any file inside a scanned repository tree to optimize that file individually.
- **Parse-time optimal by default**
  - Repositories default to an adaptive shallow flattening pass that removes barrel re-exports, splits monolithic files, isolates cold/orphan files, and rewrites relative imports.
  - Tabular/JSON single files empirically benchmark Columnar SoA and Dictionary Interning via `performance.now()` and auto-select the faster layout.
- **Switchable alternatives** — instantly re-score, diff, and compare every option side by side.
- **Actionable copies & architecture**
  - **Create folder/file copy** directly on disk via the File System Access API (Chrome/Edge), leaving your original untouched — with automatic `.zip`/download fallback in other browsers.
  - **Target any provided score** directly from the **Export** tab's ranked score list to generate a copy or inspect its `ARCHITECTURE.md` blueprint (ASCII tree, directory roles, migration checklist, and schema contract).
  - Download the restructured `.zip` (with rewritten imports, `ARCHITECTURE.md`, `BDSA_MIGRATION_REPORT.md`, `bdsa-move-manifest.json`, and a safe copy-by-default `apply-restructure.mjs` script supporting `--dry-run` and `--in-place`), or copy an AI refactor prompt.
- **Live tuning** — adjust the 6 scoring weights, B-Tree branching factor (`k`), max depth cap, barrel elimination, and monolith splitting.

---

## Strategies

### Repositories

| Strategy | Algorithm | Focus |
| --- | --- | --- |
| **Parse-Time Optimal** *(default)* | Adaptive hot/cold + label-cluster flattening | Lowest parse & traversal time |
| **Flat O(1) Index** | Prefix-keyed namespace projection | Minimum directory depth |
| **Feature-Sliced** | Weighted label-propagation community detection | High locality per feature |
| **Clean Layered** | Afferent/efferent instability (`I = Ce / (Ca + Ce)`) | Separation of concerns |
| **DAG Tiered** | Longest-path topological relaxation | Acyclic build/parse ordering |
| **B-Tree Balanced** | k-ary bucket partitioning | Bounded directory fan-out |
| **Hot/Cold Monorepo** | Churn & access-frequency partitioning | Isolated hot workspace |

Import specifiers are automatically rewritten for JS/TS (`import`, `export ... from`, `require`, dynamic `import()`), CSS `@import`, and relative Python (`from ... import`) imports.

### Single Files

| Strategy | Best For |
| --- | --- |
| **Parse-Time Optimal** *(default)* | Auto-promotes the fastest layout via in-browser median benchmark |
| **Columnar SoA** | Eliminating repeated object keys in JSON/CSV arrays |
| **Dictionary Interned** | Compressing repeated categorical strings into an integer pool |
| **Hash Map O(1)** | Keyed lookups + inverted secondary indexes |
| **3NF Normalized** | Extracting repeated dimensions and nested objects into tables |
| **Prefix Trie** | Prefix search and autocomplete |
| **B-Tree Chunks** | Sorted range shards with a lazy-loaded routing manifest |
| **Modular Split** / **Map & Dispatch O(1)** | Breaking up monolithic code files and replacing linear scans |

---

## Scoring Model

Each input is scored `0–100` (`A+`–`F`) across six axes (weights are tunable in the **Tune** drawer):

| Axis | Default Weight | Signal |
| --- | ---: | --- |
| **Parse** | `34%` | Directory depth, barrel bloat, god-files, cycles, repeated keys/values |
| **Lookup** | `18%` | Path/barrel hops, `O(n)` vs `O(1)` access patterns |
| **Cohesion** | `16%` | Newman-inspired directory modularity, Tarjan SCC cycles |
| **Entropy** | `12%` | Shannon entropy, duplicate stems, orphan files, literal repetition |
| **Clarity** | `11%` | Nesting depth, branching factor, oversized functions |
| **Locality** | `9%` | Cross-boundary coupling and single-slice readability |

### Built-in Analysis Algorithms

- **Tarjan's SCC** — detects circular dependency cycles (`src/engine/graphAnalysis.ts`)
- **Weighted Label Propagation** — clusters files into semantic vertical slices
- **Topological Relaxation** — assigns dependency tiers (`tier-0-core` upward)
- **Shannon Entropy & Levenshtein Distance** — flags redundancy and near-duplicate files (`src/engine/utils.ts`)
- **Empirical Micro-Benchmarking** — median `performance.now()` parse/lookup timings for JSON/CSV inputs (`src/engine/singleFileAnalyzer.ts`)

---

## Sample Results

Measured on the built-in presets using default weights:

| Workload | Baseline | Default Parse-Optimal | Key Impact |
| --- | --- | --- | --- |
| Legacy E-Commerce App (28 files) | 55 · 18.60 ms | 76 · 11.87 ms (`−36%`) | 3 barrels dropped, 1 god-file split, 17 imports rewritten |
| Python Analytics API (18 files) | 62 · 7.25 ms | 81 · 3.51 ms (`−52%`) | 1 barrel dropped, 16 Python imports rewritten |
| `users-directory.json` (240 records) | 54 · 0.237 ms | 86 · 0.173 ms (`−27%`) | Size `98.3 KB → 26.6 KB` (`−73%`) |
| `warehouse-inventory.csv` (200 rows) | 62 · 0.248 ms | 88 · 0.050 ms (`−80%`) | Size `15.3 KB → 11.2 KB` (`−27%`) |
| `orderProcessor.ts` (87 lines) | 66 · 0.180 ms | 90 · 0.104 ms (`−42%`) | Linear scans & literals surfaced for `Map`/interning |

---

## Getting Started

Requires Node.js 18+.

```bash
npm install
npm run dev
```

Open `http://localhost:5173/`.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server with HMR |
| `npm run build` | Type-check (`tsc -b`) and build production bundle to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run Oxlint checks |

---

## Project Structure

```text
src/
├── App.tsx                       # App state, workspace routing (Plan / Diff / Export)
├── index.css                     # Bichromatic design tokens & transitions
├── components/
│   ├── Header.tsx                # Top navigation & export trigger
│   ├── IntakeView.tsx            # Upload, paste, GitHub & sample loader
│   ├── ScoreBanner.tsx           # Score/parse summary & 6-axis bars
│   ├── StrategyBar.tsx           # Strategy selector pills
│   ├── OverviewTab.tsx           # Comparison chart, changes, findings & optional DAG
│   ├── StructureDiffTab.tsx      # Before/after trees, move table & file diff
│   ├── ExportTab.tsx             # Script, report, prompt, schema & downloads
│   └── TuningDrawer.tsx          # Weights, B-Tree factor & transform toggles
└── engine/
    ├── types.ts                  # Shared interfaces
    ├── utils.ts                  # Paths, entropy, Levenshtein, scoring helpers
    ├── importParser.ts           # JS/TS/CSS/Python import parser & rewriter
    ├── graphAnalysis.ts          # Tarjan SCC, tiers, label propagation, modularity
    ├── repoAnalyzer.ts           # Repository scanner, scorer & bottleneck detector
    ├── repoStrategies.ts         # 7 repository restructuring algorithms
    ├── singleFileAnalyzer.ts     # JSON/CSV/code profiler & empirical benchmark
    ├── singleFileStrategies.ts   # Single-file transformations & schema generator
    ├── exporter.ts               # JSZip packager, migration script & report builders
    ├── ingest.ts                 # Folder, ZIP & public GitHub API ingestion
    └── samples.ts                # Built-in demo repositories & datasets
```

---

## Notes & Limitations

- **Client-side limits:** Repository uploads cap at 260 readable files (`≤ 1.5 MB` each) and skip common build/dependency directories (`node_modules`, `.git`, `dist`, `build`, `__pycache__`, `.venv`).
- **GitHub loader:** Uses unauthenticated GitHub REST API requests (up to 120 tree paths and 24 source files fetched for import resolution), so it is subject to GitHub rate limits and public repos only.
- **Benchmarks:** JSON/CSV single-file parse times are empirically measured with `performance.now()`. Repository and code-file parse times are heuristic cost models combining depth, file bytes, complexity, barrels, cycles, and monolith penalties.
- **Applying restructures:** Always run the exported `apply-restructure.mjs` with `--dry-run` first and re-run your project's build/test suite after moving files.

---

## Tech Stack

React 19 · TypeScript · Vite 8 · Tailwind CSS v4 · Recharts · JSZip · Lucide React · Oxlint
