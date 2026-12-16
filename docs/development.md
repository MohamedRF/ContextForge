# Development

Prerequisites: Git, Rust 1.99.1 with rustfmt/Clippy, and a native C compiler/linker for bundled SQLite and Tree-sitter grammars. The root `rust-toolchain.toml` pins the compiler and components.

- Windows: use Visual Studio C++ Build Tools with the MSVC Rust target, or a complete compatible MinGW toolchain with the GNU target.
- Linux: install your distribution's C compiler and linker/build tools.
- macOS: install the Xcode command-line build tools.

The baseline host was Windows x86_64 with a complete MinGW GCC 16.2 POSIX/SEH/MSVCRT toolchain. Format, Clippy, tests and release builds also passed on the Windows, Linux and macOS GitHub runners in [run 41014286004](https://github.com/MohamedRF/ContextForge/actions/runs/41014286004). Packaged release installations remain unverified. Machine-specific bootstrap scripts and downloaded toolchains are not distributed in this repository.

Fetching/building dependencies may require network access; the application runtime does not. Keep `Cargo.lock` committed for reproducible application builds. Never commit build artifacts, local caches, or credentials.

```text
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build --workspace --release --locked
```

Desktop changes additionally require the frontend gates in `apps/desktop`
(Node 24): `npm ci`, `npm run format:check`, `npm run typecheck`, `npm run lint`,
`npm run test`, `npm run build`. CI runs these plus `npm audit` on every push/PR.

Tests construct independent temporary repositories, including Unicode paths, invalid config, ignored/binary/oversized input, Windows junctions and Unix symlinks. CLI tests run the actual binary. MCP tests use the official SDK client over a child-process stdio transport with bounded test timeouts. No private source repositories or user harness configurations are needed.

Run `cargo audit` / `cargo deny check` when installed; do not claim they ran if unavailable. Build/test each OS before adding platform claims. Keep changes focused, review the full diff, and follow the [security model](security.md) when handling source content.

### Dependency audit policy

`cargo audit` is a required CI job (`.github/workflows/ci.yml`, `audit` job) and
reads the repository-root `audit.toml` for its policy. Known vulnerabilities
always fail; the accepted informational warnings (unmaintained/unsound/yanked
transitive dependencies of the Tauri and rmcp stacks) are documented in that file
and must be re-triaged whenever `Cargo.lock` changes. `cargo deny` is the intended
license/advisory tool but is not installed in every environment; its absence is
recorded rather than treated as a clean result.

## Installing a local build

```sh
cargo install --path crates/contextforge-cli --locked
contextforge --help
```

For an isolated installation, add `--root /path/to/install-directory` and invoke its `bin/contextforge` executable. This does not publish a crate or create a GitHub release.

## Benchmark and package tooling

Development scripts use Python 3.11+ and its standard library; Python is not a
ContextForge runtime dependency. See [benchmark reproduction](benchmarking.md)
and [native package preparation](release.md). Package smoke checks run only on
the build host; actual clean-machine and other-platform evidence must be recorded
separately. The manually dispatched package workflow prepares development
artifacts without publishing releases.
