# Lint rules

What the rules are for, how to install them, and the two ways to run them.

The engine trades one class of mistake for another. Nothing here forces a re-render you did not ask
for — and nothing tells you when a write reaches no subscriber, when a component reads state it never
subscribed to, or when an effect's cleanup is silently dropped. The plugin and native registries each
contain 57 rules: 31 catalogue rules, `require-hoisted-constant`, `max-render-lines`, three `useStoreEffect` rules
(`no-store-read-in-effect-deps`, `no-inline-store-effect`, `prefer-store-effect`), the
`no-unrecognized-base` setup check, the optional `no-react-hooks-in-components` policy, six
house-style rules, two folder-size rules, and eleven opt-in rules for [functional CSS classes](../functional-classes.md)
in Tailwind v4 projects.

## Functional CSS classes

For a Tailwind v4 project, the linter can also hold a class methodology: markup carries one class
per element that names what it does (`submit-button`), and everything visual is composed below it
in floors — Palette → Role → Tone for colour, Brick → Trait → Pattern → Function for components —
each using only the floor under it. Start with a generated stylesheet:

```bash
npx carburetor-lint --init-classes src/styles/classes.css
```

It writes every floor filled with base classes: a Palette, the Roles of every family and slot behind
the `--color-*: initial` reset, a Tone per family and delivery plus the surface Tones, base Traits of
every kind (`shape-control`, `type-label`, `layout-row`, `focus-ring`, …), Patterns over them
(`pattern-button`, `pattern-field`, `pattern-card`, `pattern-badge`), a dark theme over the Roles, and
a few example Functions to replace with your own. Without a `.carburetorrc.json` it creates one
whose `classes` section names the new stylesheet, which turns the class rules on; an existing
config is never edited (the command prints the section to add), an existing stylesheet is never
overwritten, and a configured vocabulary (families, slots, deliveries, trait kinds) shapes what is
generated. Import the file from your Tailwind entry (`@import "./classes.css";`) and lint as usual.
[docs/functional-classes.md](../functional-classes.md)
describes the floors, the configuration and every rule. [docs/rules.md](../rules.md) is the
reference by rule name — what each catches, how to switch one off, and the optional `no-hooks`
preset. [docs/hazards.md](../hazards.md) is the same material by mistake, with the code that
triggers it, why it is silent at runtime, and where the rule can be wrong.

One plugin serves both hosts, because oxlint's JS plugin API is ESLint's.

**oxlint** — one `extends` line; the plugin travels next to the preset:

```json
{
  "extends": ["./node_modules/@react-carburetor/core/dist/lint/recommended.oxlintrc.json"]
}
```

**ESLint v9+** — add the plugin to an existing TypeScript flat config with a TS/TSX parser already
configured:

<!-- example:file examples/readme/Tooling/EslintConfig.js -->
```js
import carburetor from '@react-carburetor/core/lint';

export default [
    {...carburetor.configs.recommended, files: ['src/**/*.{ts,tsx}']},
];
```

In the recommended preset, `error` marks a hazard that silently loses an update, a subscription or a
re-render; `warn` marks the rules that rest on a heuristic — a method name, a dependency array — where
you have to judge the report. `no-module-level-store` is **off**: a module-level store is the right
pattern in a client-only application, and the rule only makes sense once you render on a server, so
switch it on then.

Detection is syntactic. Fixed component bases are `AntiHookComponent` and
`ScopedAntiHookComponent`; fixed store bases are `Carburetor` and `ResourceCarburetor`; the
recognized render method is `render`. Directly extending a recognized base works, and so does a base declared in the same file;
a project base imported from another file has to be listed in `componentBases`/`storeBases`, and
`no-unrecognized-base` points out a class that needs it. Most rules accept severity; `require-module-function` additionally accepts `scope: "all"` (default) or `"classes"`, `max-render-depth` and `max-render-lines` accept `max`, and the house-style rules take their options in the same `["error", {...}]` entry. Use `off` or a host suppression comment for rules that do not fit, or the standalone linter's `carburetor-disable` comment.

```json
{
  "rules": {
    "carburetor/no-module-level-store": "error",
    "carburetor/no-get-data-in-render": "error"
  }
}
```

One rule replaces a built-in: `typescript/unbound-method` (and `@typescript-eslint/unbound-method`)
cannot see `@bind` and reports correct usage as an error, so turn it off and rely on
`carburetor/require-bind-for-passed-method`, which is decorator-aware and also catches the reverse
case.

## The binary and the bridge

The rules are implemented once, in Rust (`native/src/rules/`). What `@react-carburetor/core/lint`
ships is a bridge: it runs that binary once per lint run and reports through the host's own
`context.report`. It reports diagnostics for saved files on disk, not unsaved buffers, which are not
analyzed. Disk changes invalidate cached results. Two ways to run them, good at different things.

**Standalone (`carburetor-lint`)** —
`npm i -D @react-carburetor/lint` fetches the one binary matching your machine, and
the rules run without starting a linter: `npx carburetor-lint
--fix-dry-run src` to see what would change, `--fix` to change it. This is the fast path —
about 20 ms over this repository against 585 ms for the same rules through oxlint — and the
only one that rewrites code. It reads its own `.carburetorrc.json` (or `--rule`/`--config`),
not your oxlint or ESLint config; it honours its own `carburetor-disable` comments; it has no
editor integration. It is a command, not a plugin.

**The bridge (`@react-carburetor/core/lint`)** — the `extends` line or flat-config snippet above.
Everything the host already does keeps working for these rules: one config file, one
suppression-comment syntax, per-project severity, and diagnostics for saved files on disk; unsaved
buffers are not analyzed. What it cannot do is
apply fixes: diagnostics arrive through `context.report`, and no host exposes a plugin API that
could hand a native fix back. It also needs the binary on disk — `@react-carburetor/lint` is installed
as a dev dependency of your project (`pnpm add -D @react-carburetor/lint`) and the bridge finds the
platform binary through it, so no extra step is needed; alternatively point `CARBURETOR_LINT_BIN`
at a built binary, or run
`cargo build --release` inside `native/` in a checkout of this repository. With none of those,
the run fails loudly and names the missing platform package; a missing binary never looks like
a clean run.

On Linux, `oxlint --type-aware` reserves a lot of address space up front, and the kernel's default
overcommit heuristic can then refuse to start the binary from inside it: every file fails with
`spawnSync ... ENOMEM` although memory is free. Run `sudo sysctl -w vm.overcommit_memory=1` before
linting (in CI, as a step before the lint step), or run the rules with `npx carburetor-lint` instead;
this repository's own CI does the former.

The measurements are this repository's, taken the way [native/README.md](../../native/README.md)
describes.
