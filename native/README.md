# carburetor-lint

The native implementation of React Carburetor's lint rules: one process over a directory tree,
parsing in parallel, instead of a JavaScript rule invoked per file through a linter's plugin bridge.
The shipped plugin is a thin bridge to this binary; it reports native findings through the host's
`context.report`, so host suppressions and severity settings still apply.

```bash
cargo build --release
./target/release/carburetor-lint ../lib/src --format=json
```

Before the first run, the JavaScript bridge checks `--version` (a protocol number) against the
version it was built for. A stale binary fails lint with `the native binary at ... is from a
different version ...`; rebuild it with `cargo build --release` inside `native/`, or install a
matching `carburetor-lint`.

## Why native, in numbers

Earlier 22-rule measurement on a 157-file tree, best of several runs:

| Pass | Time |
|------|------|
| oxlint's own native rules, whole tree | 315 ms |
| the same plus 22 rules as a JavaScript plugin (historical baseline) | 585 ms |
| native binary at the time, whole tree | **20 ms** |

That JavaScript rule layer cost 270 ms; the old native pass took 20 ms including tree walking,
parsing and result serialization. These are historical figures, not timings for the current
26-rule build.

On 2026-09-24, a local Windows release build scanned the current `lib/src` tree (88 TS/TSX files)
in seven alternating on/off pairs after two warmups per mode. The median end-to-end times were
**16.7 ms** with both allocation rules enabled and **15.6 ms** with both disabled. The 1.1 ms
difference is within the observed run-to-run spread; it is a local trend, not a CI threshold or a
comparison with the older 157-file measurement. The off mode added
`--rule=carburetor/require-method-for-closure=off` and
`--rule=carburetor/require-module-function=off` to the command above.

The reason this matters is not developer patience. These rules run on every commit in every project
that uses the library, so the difference is multiplied by all of them — the same argument the engine
itself makes about re-renders and allocations.

## How it relates to the JavaScript plugin

The plugin in `../plugin/src` stays, but as a **bridge** rather than a second implementation: it runs
this binary once per lint run and reports what it found through the host's own `context.report`. That
buys three things for free — suppression comments, editor diagnostics and per-project configuration
are all applied by oxlint or ESLint, exactly as for any other rule.

"Once per lint run" is a hard requirement, and it is met by measurement rather than by hope: ESLint's
multithreaded mode runs one process with several worker threads (shared `process.pid`, distinct
`threadId`), so the bridge keys the run by pid, lets the first worker win an atomic lock, and has the
others wait for its result.

## Running it directly

The binary is also usable on its own, so a CI job can check the carburetor rules without starting
Node at all — which is the cheapest form of the same energy argument.

```bash
carburetor-lint [options] [paths...]
```

| Option | Meaning |
|--------|---------|
| `--config <path>` | configuration file; default `./.carburetorrc.json` when it exists |
| `--rule <name>=<severity>` | override one rule: `error`, `warn` or `off` |
| `--format <human\|json>` | output format; default human |
| `--deny-warnings` | fail the run on warnings too |
| `--keep-overlaps` | keep `no-function-in-render` alongside the allocation rules that report the same function |
| `--fix` | write every available fix to disk |
| `--fix-dry-run` | print what `--fix` would change, without writing it |
| `--stdin <path>` | lint standard input as this file instead of walking any path |
| `--init-classes <path>` | write a stylesheet with every functional-class floor filled with base classes, and a config naming it when there is none; lints nothing |
| `-V`, `--version` | print the version and the bridge protocol, then exit |
| `-h`, `--help` | print the usage |

Every valued flag takes both spellings, `--flag value` and `--flag=value`.

**Configuration.** JSON, because serde_json is already a dependency and oxlint, the ESLint host and
this crate then share one format — one format, no second parser. An unknown key is rejected rather
than ignored, so a typo fails loudly. The keys of `.carburetorrc.json`:

| Key | Holds |
|-----|-------|
| `rules` | per rule, a severity (`error`, `warn`, `off`) or `[severity, options]`; names bare or with the `carburetor/` prefix |
| `ignore` | glob patterns the walk skips |
| `overrides` | `[{files: [globs], rules: {...}}]`: rule settings for the files the globs match |
| `componentBases`, `storeBases` | project base classes the rules recognise as components and stores, added to the built-ins |
| `classes` | the functional-class section: the stylesheets to read and the methodology's vocabulary ([`../docs/functional-classes.md`](../docs/functional-classes.md)) |
| `root` | the directory `ignore`, `overrides` and `classes.css` resolve against, relative to the config file; the plugin bridge sets it |

Nine rules take options, validated when the config loads: `require-module-function` (`scope`),
`no-react-hooks-in-components` (`modules`, `allow`),
`max-render-depth`, `max-render-lines`, `max-folder-files` and `max-folder-dirs` (`max`), `max-line-length`, `no-parent-import` (`roots`) and `require-tsdoc`; see
[`../docs/rules.md`](../docs/rules.md). A missing default config is not an error — the defaults
apply — but a `--config` path that is not there is, because the caller asked for that exact file.

The defaults follow `../plugin/src/recommended.mts`; the
functional-class rules stay off until configured. The bridge applies each host's enabled rules and
suppression comments. A native rule set to `off` never runs, so turning rules off makes the pass
cheaper rather than only quieter.

Recognition is syntactic: component bases are `AntiHookComponent` and `ScopedAntiHookComponent`,
store bases are `Carburetor` and `ResourceCarburetor`, plus whatever `componentBases` and
`storeBases` add; render is recognised by the method name `render`. A class that extends a base
imported from another file and not listed there is reported once by `no-unrecognized-base`, since
no other rule would check it. Disable recognition by suppressing a diagnostic or setting that rule's
severity to `off`.

**Hook-free components.** `no-react-hooks-in-components` is an error by default. A codebase that keeps its
hooks turns it off:

```bash
carburetor-lint --rule=carburetor/no-react-hooks-in-components=off src
```

It follows React import/require identities and unchanged aliases, including `use` itself, while
leaving unrelated same-named functions and instance read APIs alone. The supplied Node plugin
exposes the same rule alone as the `no-hooks` preset to Oxlint and ESLint; see
[`../docs/rules.md`](../docs/rules.md#hook-free-components).
This is an architectural check, not a zero-GC guarantee.


**Suppression comments.** `carburetor-disable-next-line <rules>` for the line below, and
`carburetor-disable <rules>` for the whole file. The oxlint spellings `oxlint-disable-next-line` and
`oxlint-disable` are honoured identically, so one comment silences a rule in both linters. With no
rule list a directive silences every carburetor rule. A directive must be the whole comment: prose
that merely mentions one silences nothing.

**Exit codes.** `0` clean, `1` problems found, `2` the linter itself failed — an unreadable or
malformed config, an invalid command line, missing or unreadable paths, file-read or traversal
errors. The npm launcher also exits `2` when it cannot start the native binary or it terminates by
signal. CI has to tell a broken tool from a failing check.
A warning alone does not fail the run, the line oxlint draws too; `--deny-warnings` opts in.

**The walk** honours `.gitignore` and the config's `ignore` patterns, and never enters
`node_modules`, `dist`, `target` or `worktrees` whatever the ignore files say.

**Stylesheets.** With a `classes` section in the config, the binary also reads the stylesheets its
`css` globs name: all of them once, in parallel, before any file is checked, into an index of the
classes they define. The walk then checks each matching `.css` file with the ten stylesheet rules,
and `require-function-class` checks every `className` against the index. `--stdin` takes a
stylesheet buffer as well as a component one. A `root` key moves the directory those globs (and
`ignore` and `overrides`) resolve against; the plugin bridge sets it, because its generated config
lives in a temporary directory. See [`../docs/functional-classes.md`](../docs/functional-classes.md).

**Fixes.** A rule may attach a fix — a byte range and its replacement text — to a diagnostic;
`--fix` applies every one it can and `--fix-dry-run` previews the same result as a diff without
touching disk. Not every violation has one: a fix only exists where the rewrite is unambiguous, and
a rule says nothing rather than guess. Two fixes that overlap in one file are resolved by keeping
whichever starts first and leaving the other for a later pass, since applying it shifts the text the
second fix's offsets were computed against; the file is re-parsed and re-checked after every change,
up to ten passes, so a fix that turns out not to resolve its own violation cannot hang the tool. A
fix that would leave the file unable to parse is discarded instead of published — the last text
known to parse is what gets written, or previewed. Writing goes through a temporary file and a
single rename, so a process killed mid-write leaves the original untouched. `no-lifecycle-class-property`
is the first rule with one: a plain `name = () => body` property becomes `name() body`, the method
form the base class actually dispatches to.

## Benchmarks

`benches/lint.rs` runs the release binary on generated projects — 2 000 module functions, 2 000
functional classes with their markup, and an `--init-classes` scaffold — with
[bench-scale-tool](https://crates.io/crates/bench-scale-tool): each workload runs the number of
iterations pinned in `bench-iters.txt`, so the wall time of a run is the speed signal, and each
project is checked once before timing, so a binary that stopped analysing cannot look fast.

```bash
cargo bench --bench lint                   # the pinned counts
cargo bench --bench lint -- --scale 0.2    # a fifth of every count (or BENCH_SCALE=0.2)
cargo bench --bench lint -- --calibrate 1  # re-pin each count to about one second
cargo bench --bench lint -- classes        # only the workloads whose id contains "classes"
```

A workload missing from `bench-iters.txt` is calibrated on the spot and the file is rewritten;
commit it. The Performance validation workflow runs the benchmarks once, adds their table to the
job summary and uploads the file with its artifacts. They are informational: the blocking scaling
guards stay the `lint-binary/*` gates in `perf/gates/`.

## The npm packages

The packages are published on npm under the `@react-carburetor` scope.

The binary ships the way oxlint ships its own: `@react-carburetor/lint` on npm is a launcher script
that finds the compiled binary and hands it your arguments, stdio and exit code, and the
megabytes live in a platform package beside it, `@react-carburetor/lint-<platform>`. The launcher
package lists all eight under `optionalDependencies`, and each platform package declares `os` and
`cpu` — `libc` too on linux, where glibc and musl builds are not interchangeable — so an
install downloads exactly the one binary that runs on the installing machine: `w32-x64`,
`w32-arm64`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-x64-musl`,
`linux-arm64-gnu`, `linux-arm64-musl`.

```bash
npm install --save-dev @react-carburetor/lint
npx carburetor-lint --format=json src
npx carburetor-lint --fix src
```

The packages live in `../npm/`, one directory each, versioned in lockstep with this crate. The
`native-packages.yml` workflow (called by CI, and runnable alone) builds all eight cargo targets
on their own operating systems (the two macOS ones only when asked for, see `docs/releasing.md`). Each leg checks the binary's portability (glibc symbols within the
2.28 floor, no shared libraries for musl, no Visual C++ runtime on Windows, system dylibs and a
macOS 11 target on macOS), runs it against a fixture — compiling for a target proves nothing about
the result — packs it with `THIRD-PARTY-LICENSES.txt`, installs the packed tarball next to the
launcher and runs it from there, and uploads the tarball as an artifact. The manual Release
workflow requires a successful full-tier CI run on the exact SHA (it starts one when there is
none), downloads those artifacts, packs and verifies the packages, then publishes the eight
platform packages, `@react-carburetor/lint`, and `@react-carburetor/core` in that order, and finally installs
the published packages from the registry on every platform. Its default is `dry_run: true`; trusted OIDC publishing or `NPM_TOKEN` is supported,
and already-published versions are skipped. See [`../docs/releasing.md`](../docs/releasing.md).

The lint bridge in `../plugin/src` looks the binary up through the same platform packages, so a
project using `@react-carburetor/core/lint` should install `@react-carburetor/lint` alongside it. When
neither a platform package nor a `CARBURETOR_LINT_BIN` override nor a workspace build is
present, the bridge fails loudly, naming the missing platform package — a missing binary is a
broken install to report, never a silent, wrong "no problems". The bridge also checks the
binary's `--version` protocol before the first run, so a binary older than the plugin fails
with a rebuild instruction instead of silently misbehaving.

The source and every npm tarball are offered under `MIT OR Apache-2.0`; see the
repository's [dual-license notice](../LICENSE).

## Layout

- `src/main.rs` — the command line, the walk, the parallel parse, the fix loop, the output formats,
  the exit codes.
- `src/config.rs` — severity per rule and ignore patterns.
- `src/suppression.rs` — the disable directives one file carries.
- `src/fix.rs` — applying a rule's suggested edit: overlap resolution, the atomic write, the dry-run
  diff.
- `src/rules/` — one module per rule, named after it, with the hazard it detects in the header.
  `src/rules/classes/css/` is the stylesheet front end the functional-class rules share: the
  scanner, the Brick table, floor placement and the class index.
- `tests/cli.rs` — the end-to-end tests, run against the built binary.
- `benches/lint.rs` — fixed-iteration benchmarks of the binary; `bench-iters.txt` pins their counts.

Rules are specified in `../docs/hazards.md`: for each one, the code that triggers it, why it is
silent at runtime, the supported form, and where the rule can be wrong. The specification is the
contract; this crate and the bridge are implementations of it.

Dependency versions are pinned exactly (the bench harness, a dev-dependency, too), including the parser: oxc's AST types change between minor
versions, and an unpinned parser would break the rules silently rather than loudly.
