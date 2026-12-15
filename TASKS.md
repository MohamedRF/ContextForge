# Development progress

The former internal tracker was removed in commit 595235b. Existing engine work
and validation history remain in Git history and docs/development.md; no previous
phase numbering is reconstructed or replaced here.

## Desktop Development

- [x] Milestone A: shared facade, Tauri 2 window, typed IPC, real project/status UI.
- [ ] Milestone B: persistent registrations, native folder selection, indexing,
  progress, search and source outlines.
- [ ] Milestone C: dependencies, Git impact and context builder using existing engines.
- [ ] Milestone D: executable discovery, MCP configuration preview and validation.
- [ ] Milestone E: platform builds, security review, integration tests, documentation
  and GitHub prerelease. Signing requires distribution credentials.

Acceptance and validation evidence will be recorded below as work proceeds.

### Milestone A — verified on Windows, 31 October 2026

- Added `contextforge-service`, shared orchestration/registry/integration services,
  and the `apps/desktop` native adapter and React interface.
- Actual optimized Windows window launched. Native folder selection registered
  a Unicode-path repository; project/status results appeared in React.
- CLI indexed that same registered repository (3 source files) independently.
- Rust formatting, warning-free workspace Clippy and workspace tests passed.
- Frontend formatter, typecheck, lint, five tests and production build passed;
  npm audit reported zero vulnerabilities.
- Separate-process indexing-lock and cancellation-rollback tests passed.
- Windows GNU CLI ZIP was extracted and smoke-tested by `scripts/package.py`.
- After unlocking Windows, the NSIS installer completed with exit code 0. Its
  installed application restored the registered repository and displayed the
  CLI-created index (3 files). Native keyboard search, cited results, source and
  symbol navigation, and dependency traversal were exercised successfully.
- Git impact UI testing found a Windows CRLF false-positive case. The shared Git
  engine now uses libgit2's text-conversion policy, preserves raw source evidence
  and rejects changed snapshots. Both CRLF and explicit `-text` regressions pass.
- Actual Windows screenshots are stored under `docs/images`. Broader UI workflows,
  clean-machine installs, signing, notarization and production acceptance remain
  outstanding; the task tracker deliberately does not mark those milestones done.

### Desktop preview publication — verified 31 October 2026

- Published [`v0.1.0-desktop-preview.1`](https://github.com/MohamedRF/ContextForge/releases/tag/v0.1.0-desktop-preview.1)
  from `cdc1ad8` as an unsigned GitHub prerelease with 16 assets: Windows x64
  NSIS installer and CLI ZIP, plus macOS ARM64/Intel app ZIP, DMG and CLI ZIP,
  each with a SHA-256 sidecar.
- Native artifact workflow 41174192293 (attempt 2, after an `hdiutil` "Resource
  busy" macOS ARM failure) and CI workflow 41174192276 completed successfully for
  the release commit. All three archives were downloaded from that run and passed
  checksum, PE/Mach-O architecture, bundle metadata and internal build-fingerprint
  validation before upload.
- The public release endpoint and remote tag were verified after publication.
  Signing, notarization, clean-machine installation, macOS GUI launch and real
  Claude/Codex sessions remain outstanding, so Milestone E is still open.

The next acceptance checks cover Milestones B–D in the native window, installer
lifecycle, and the corrected macOS/Windows artifact workflow. Advanced search
filters, full textual diff rendering, GUI editing of all repository settings,
automatic stale-index detection and richer operation history remain tracked work;
the first desktop release is explicitly a developer preview.

### Improvement batch — verified on Windows, 5 November 2026 (Milestones still open)

- `doctor` now includes a read-only freshness probe (`memory status` hashes)
  under `knowledge` in JSON output and a validated/stale summary in text
  output. `status` output is unchanged. A new CLI regression test verifies
  validated → stale → read-only behavior.
- `benchmarks/run.py` measures peak RSS and CPU time on Unix via
  `resource.getrusage(RUSAGE_CHILDREN)` (Linux KiB → bytes, macOS bytes),
  replacing null fields. `docs/benchmarking.md` updated. Windows 4-file
  smoke run passes; Unix execution not run on this host.
- Crate metadata completed for crates.io readiness (descriptions, keywords,
  categories, `authors`/`repository`/`homepage`) in all `crates/*/Cargo.toml`.
- Docs clarified: CLI `setup` is preview-only, desktop Integrations can back up
  and atomically apply/remove entries. `README.md` capability table, doctor
  description, freshness note, `docs/integrations.md`, `docs/known-limits.md`,
  and `CHANGELOG.md` updated; README now embeds `docs/images/` screenshots.
- Desktop `api.ts` mirrors Rust bounds client-side (`clampBudget`,
  `clampDepth`, `clampOffset`, `normalizeQuery`/`normalizeSelector`/
  `normalizePath`) and hardens `errorMessage()` for Tauri errors. New
  `api.test.ts` adds validation tests.

Checks performed on Windows x86_64 GNU (Rust 1.99.1, Node 24): `cargo fmt
--all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D
warnings`, `cargo test --workspace --locked` (84 tests), `cargo build
--workspace --release --locked`, `npm run typecheck`, `npm run lint`,
`npm run test` (9 tests), `npm run build`, `python -m py_compile`
benchmark/package scripts, and a 4-file 1-repeat benchmark smoke (exit 0,
usage fields present). Unavailable on this host: Unix/macOS benchmark
execution, macOS GUI launch, clean-machine installer test, signing/
notarization, and real Claude/Codex/Cursor/VS Code sessions. No milestone
checkbox is marked done; Milestones B–E remain open.

### MCP annotation fix — verified on Windows, 12 November 2026 (Milestones still open)

- All seven MCP tools now emit an explicit `idempotentHint` annotation
  (`true`) alongside the existing `readOnlyHint`/`destructiveHint`/
  `openWorldHint`. Handler tracing showed every tool is read-only with no
  side effects on repeat calls: context packing, Git impact, graph
  traversal, reference search, index search, symbol outlines and the
  project map all run on read-only SQLite connections, in-memory graph
  construction, libgit2 read-only access and read-only filesystem walks.
  A changing captured snapshot does not make a read non-idempotent.
- The stdio `tools/list` integration test
  (`stdout_is_protocol_only_and_eof_exits_cleanly`) now asserts explicit
  boolean `readOnlyHint`, `destructiveHint`, `idempotentHint` and
  `openWorldHint` values for all seven tools. Tool names, descriptions,
  schemas, handler behavior and other annotations are unchanged.

Checks performed on Windows x86_64 GNU (Rust 1.99.1, Node 24): `cargo fmt
--all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D
warnings`, `cargo test --workspace --locked` (all pass, 4 MCP stdio tests),
`cargo build --workspace --release --locked`, `npm run typecheck`,
`npm run lint`, `npm run test` (9 tests) and `npm run build`. Not run:
macOS/Linux validation and the other M8ven findings (out of scope).

### Improvement batch — verified on Windows, 27 November 2026 (Milestones still open)

- **Registry capacity edge case (Phase 2):** `Registry::add` now performs the
  duplicate lookup and the capacity decision in one IMMEDIATE transaction. At the
  256-project limit, re-adding an existing repository returns its id instead of a
  spurious "limit reached" error; a genuinely new repository at capacity is still
  rejected. New regression `registry_at_capacity_readds_existing_but_rejects_new`
  fills the registry to 256, re-adds an existing repo, and confirms a new one is
  rejected.
- **CI gaps and dependency audit (Phase 2):** CI now runs the frontend
  `format:check` and a dedicated `cargo audit` job. A repository-root `audit.toml`
  records the policy: vulnerabilities always fail; accepted informational warnings
  (unmaintained/unsound/yanked transitive Tauri/rmcp dependencies) are documented
  and re-triaged on lockfile changes. Compatible lockfile updates resolved all four
  advisories recorded previously — libz-sys 1.1.33 (RUSTSEC-2026-0544), cookie
  0.18.3 (RUSTSEC-2026-0594), url 2.5.9 (RUSTSEC-2026-0592) and rmcp 3.9.0
  (RUSTSEC-2026-0462). `cargo audit` now exits 0 with seven documented warnings
  (chrono, proc-macro-error, zbus_names, zvariant, zvariant_derive, glib,
  async-executor). Affected shipped paths: libz-sys via libgit2-sys/git2 (CLI,
  service, desktop); cookie/url via tauri (desktop, all OS); rmcp (CLI stdio
  server, not the Streamable HTTP client the advisory covers).
- **Benchmark peak RSS (Phase 4):** `benchmarks/run.py` now reaps each child with
  per-child `os.wait4` rusage on Unix, so peak RSS is the operation's own
  `ru_maxrss` and no longer carries forward from earlier operations via
  `RUSAGE_CHILDREN`. Per-operation CPU and wall time are preserved. Windows
  GetProcessMemoryInfo path is unchanged; a 4-file Windows smoke run passes and
  `python -m py_compile` is clean. The Unix `os.wait4` path was not executed on
  this Windows host.
- **Reliable desktop citations (Phase 1):** Citations now carry cited path,
  line/range, source kind and captured fingerprint through Search, Dependencies,
  Git Impact and Context Builder. `file_preview` returns the current source
  fingerprint so Code Explorer can verify a citation: on a match it opens at the
  cited line and highlights the range; when the file has changed or is gone it
  shows the captured snippet and explains why it differs from current source, so
  deleted files and historical revisions keep their original captured context.
  Search and Context Builder citations carry fingerprints (verified); Dependencies
  and Git Impact citations carry path/line and open at that line. New
  `Explorer.test.tsx` covers matching, edited and deleted files.
- **Indexing diagnostics (Phase 5):** `ProjectMap` reports `truncation_reason`
  (`entry_limit` / `depth_limit` / `file_limit`) so users can tell which bound was
  hit. Index `Truncated`/`SnapshotTooLarge` errors and the CLI `projectmap`/
  `doctor` output now explain the bound and how to scope indexing (ignore
  patterns / per-file size). Desktop Explorer surfaces the reason. Core test
  asserts the `file_limit` reason. Scoped/monorepo indexing and limit-raising
  remain future work pending profiling.
- **Search filters (Phase 6):** The shared Rust search gained optional path
  (case-insensitive substring), language and symbol-kind filters via
  `search::search_filtered`; `search::search` is unchanged and preserves the
  default ranking. A `kind` filter restricts results to symbol hits. Exposed as
  `--path/--language/--kind` on the CLI `search` command and optional
  `path`/`language`/`kind` on the MCP `search_context` tool; existing contracts
  and defaults are unchanged. Index and CLI regression tests cover language and
  kind filtering and rejection of an unsupported language. Graph alias/re-export
  resolution and published before/after benchmarks remain future work.

Checks performed on Windows x86_64 GNU (Rust 1.99.1, Node 24): `cargo fmt
--all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D
warnings`, `cargo test --workspace --locked` (all pass), `cargo build
--workspace --release --locked`, `cargo audit` (exit 0, seven documented
warnings), `npm run format:check`, `npm run typecheck`, `npm run lint`, `npm run
test` (13 tests) and `npm run build`. Unavailable on this host: Unix/macOS
benchmark execution, macOS/Linux GUI, clean-machine installer test,
signing/notarization, `cargo deny`, and real Claude/Codex sessions. No milestone
checkbox is marked done; Milestones B–E remain open. Remaining roadmap work not
started here: Phase 3 full freshness report/debounced recheck, Phase 7
Windows ACL/hard-link and MCP peer-quota hardening, Phase 8 native acceptance.

### Desktop search freshness — verified with Windows automated checks, 24 November 2026

- Search can check the selected repository's index against eligible local source
  files through the shared Rust fingerprint check. A missing or stale index has
  an indexing action, and the check runs again after indexing in Search.
- A Rust service regression covers a registered Unicode-path repository through
  missing, fresh, edited and reindexed states. A desktop test covers the search
  controls and verifies that a new check runs after returning to Search.
- Windows GNU Rust formatting, workspace Clippy with warnings denied, workspace
  tests and the locked release build passed. Desktop formatting, type checking,
  lint, all 10 tests and the production frontend build passed.
- `npm audit --audit-level=moderate` reported zero vulnerabilities. `cargo audit`
  flagged four advisories in the existing lockfile (RUSTSEC-2026-0462,
  RUSTSEC-2026-0544, RUSTSEC-2026-0592 and RUSTSEC-2026-0594) and seven warnings.
- Native GUI, installer and macOS/Linux validation were not performed for this
  change. `cargo deny` was unavailable.

### Read-once indexing and single-path outlines — verified on Windows, 14 December 2026 (Milestones still open)

- Discovery gained a shared internal scan: `project_map` keeps its exact
  output contract, and the new `Repository::scan_sources` retains validated
  contents so indexing, `memory status` and Git worktree snapshots read each
  eligible file exactly once instead of once for validation and again for
  content. The 64 MiB snapshot cap aborts the scan itself (via the
  `on_source` callback) before oversized input is materialized. Cancellation
  during the scan maps to the existing index `Cancelled` error, preserving
  the `reading`-phase progress/cancellation semantics desktop and the
  separate-process lock test rely on.
- `parser::analyze` now checks the single requested path with
  `source_path_allowed` plus `read_source` instead of building the whole
  repository map; missing/binary/oversized files still fail closed through
  `read_source`. New `parse_source_with_fingerprint` lets indexing reuse the
  fingerprint it already computed instead of hashing every parsed file twice.
- Indexing parses in 64-file chunks checked through the progress callback;
  chunks with at least 32 changed files fan out over up to eight worker
  threads (one Tree-sitter parser per file call) with deterministic
  insertion into the path-keyed prepared map, including the rebuild path.
  Brand-new files skip derived-row deletes (no prior rows exist), rebuilds
  clear derived tables once inside the same transaction instead of per file,
  and the symbols insert uses the connection statement cache. The deliberate
  read-and-hash-every-file freshness contract is unchanged: no mtime/size
  skipping was introduced.
- Release profile now uses thin LTO with one codegen unit.
- Benchmarks (`benchmarks/run.py`, 3 repeats, median wall time, this host)
  before → after: 1000-file unchanged reindex 397 ms → 229 ms, single-edit
  417 ms → 247 ms, single-file outline 212 ms → 22 ms; 100-file equivalents
  65 ms → 46 ms, 71 ms → 53 ms, 42 ms → 21 ms. Search/graph/context unchanged
  within noise. Cold index is dominated by first-touch scan cost on the
  just-created benchmark fixture (phase timing, since reverted: ~2.4 s of a
  ~2.5 s cold run in scan vs ~55 ms parse+write+commit; a warm scan of the
  same fixture takes ~220 ms), so no reliable cold-index speedup is claimed;
  medians ranged 2.1–2.8 s across runs.
- New regression tests: core scan/project-map parity, truncation parity and
  scan cancellation; service cancellation during the read-once scan
  preserving the committed snapshot; parser single-path outline stability
  across unrelated edits in a 40-file repository.

Checks performed on Windows x86_64 GNU (Rust 1.99.1, Node 24): `cargo fmt
--all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D
warnings`, `cargo test --workspace --locked` (all pass), `cargo build
--workspace --release --locked`, desktop `npm run typecheck`, `npm run lint`,
`npm run test` (13 tests) and `npm run build`, plus before/after
`benchmarks/run.py` runs at 100/1000 files. Not run: macOS/Linux validation
and benchmarks, native GUI, clean-machine installer test, signing/notarization,
real Claude/Codex/Cursor/VS Code sessions. No milestone checkbox is marked
done; Milestones B–E remain open.

### Desktop UX batch — verified on Windows, 14 December 2026 (Milestones still open)

- Search filters reached the desktop: `search_code` now accepts optional
  path/language/kind filters (empty means none), the client mirrors Rust
  bounds in `searchFilterArgs`, and Search gained path/language/kind controls
  with a "Filters on" indicator. Default unfiltered search is unchanged.
- Freshness is checked automatically for the selected repository (shared
  60-second cache between the app-level query and Search): the Dashboard
  metric shows validated/stale/no-index instead of a permanent "not checked",
  the selected project card badges "Stale — reindex", and Search keeps an
  explicit Recheck action.
- Indexing feedback is per project: cards disable only the indexing project,
  show phase-appropriate determinate/indeterminate progress (reading shows a
  file count, not "/ 0"), and expose Cancel without switching projects.
  Error toasts now persist until dismissed; only successes auto-dismiss.
- `Ctrl/Cmd+K` opens a command palette (views, add/index repository, project
  switching, and current-repository files) with keyboard navigation; the
  topbar search button opens it too. View and sidebar state persist locally.
- Dependencies: symbol/file autocomplete from indexed search hits, selecting a
  suggestion or "Use as next starting node" runs the graph immediately, the
  canvas uses a depth-layered layout with neighbor highlighting, a
  resolved/heuristic legend, drag-pan, and roving tabindex.
- Git Impact auto-analyzes on entry and on mode change, offers common base
  refs, and retries failures. Context Builder gained budget presets, a token
  usage bar, per-snippet Exclude/Include curation applied to copied
  Markdown/JSON, and retry. Search gained recent-query chips and per-result
  copy feedback. Explorer gained directory-grouped files with language
  badges, arrow-key navigation, retries, and clickable symbol/occurrence
  jumps with line highlighting. Integrations cards keep per-harness
  validation/apply status. Settings gained Index diagnostics backed by new
  typed Tauri commands (`knowledge_status`, `clear_knowledge`,
  `rebuild_knowledge`) calling the existing Rust memory lifecycle, with
  two-step confirmation for destructive actions.
- Deferred deliberately (recorded, not silently dropped): an `indexed_at`
  timestamp needs an index schema addition; full textual diff rendering for
  Git Impact needs diff lines exposed by the Git engine; parser-span syntax
  highlighting, collapsible/virtualized Explorer trees, and an onboarding
  tour remain future polish. No CLI/MCP contracts changed.

Checks performed on Windows x86_64 GNU (Rust 1.99.1, Node 24): `cargo fmt
--all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D
warnings`, `cargo test --workspace --locked` (all pass), `cargo build
--workspace --release --locked`, desktop `npm run format:check`, `npm run
typecheck`, `npm run lint`, `npm run test` (14 tests) and `npm run build`.
Not run: native GUI interaction beyond the automated component tests,
macOS/Linux builds, clean-machine installer test, signing/notarization, real
Claude/Codex/Cursor/VS Code sessions. No milestone checkbox is marked done;
Milestones B–E remain open.
