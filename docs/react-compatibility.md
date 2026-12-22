# React compatibility

`@react-carburetor/core` never bundles React: every class extends the `React.Component` your app
installs, and the interop hooks call straight into your app's own React runtime. This page
covers the supported versions, how that binding works, the one hazard specific to this library
(several copies sharing one process) and the generic one that isn't (a duplicate React install),
and how both are tested.

## Supported versions

| Entry | Peer `react` range | Notes |
|---|---|---|
| `.` (core) | `^18.0.0 \|\| ^19.0.0` | CI's React 18 job installs exactly 18.3.1; it is not a claim that 18.0 is tested. |
| `./interop` | same range | Uses `useSyncExternalStore`, added in React 18.0; there is no React 17 shim. |
| `./engine` | none | The engine without the React layer; it never loads `react`. `react` is an **optional** peer for that reason. |

`@types/react` is an **optional** peer, `^18.0.0 || ^19.0.0`: both major versions type-check the
same consumer code cleanly (checked against `@types/react` 18.3.x and 19.3.x). A plain-JS
consumer with no `@types/react` installed gets no peer warning; a TypeScript consumer outside the
range does.

`react-dom` is not a peer dependency at all — nothing under `dist/` imports it. Rendering is
entirely the consumer's job.

## Runtime requirements

The package declares Node.js `>=24.0.0`. CI installs the packed package on Node 24.0.0, on the newest
24 and on the newest Node release. The cache uses `WeakRef`, and `keyedComputed` also uses
`FinalizationRegistry`; browser runtimes need support for both (Chrome 84+, Firefox 79+, Safari 14.1+).
Async resources and store lifecycle signals also require a global `AbortController`, available in Node and
supported browsers. None of these APIs is polyfilled. An embedded runtime must provide a compatible `AbortController` before using resource
loading or store lifecycle signals; the library has no fallback. A signal passed to `fetch` must
also be accepted by that runtime's implementation. Native linter packages are published for Windows x64/arm64,
macOS x64/arm64, and Linux x64/arm64 on glibc and musl; these are not JavaScript runtime
limits.

## How the library binds to your React

- Every build variant (`esm`, `cjs`, `esm-prod`, `cjs-prod`) imports React as an **external**
  module — `import * as React from "react"` / `require("react")` — never bundled.
- JSX compiles to classic `React.createElement` calls, not the automatic `react/jsx-runtime`
  transform, so there is no dependency on which `jsx-runtime` module a bundler resolves.
- Because `React.Component` is read live from your own `react` install, `class Foo extends
  AntiHookComponent` really does extend *your* `React.Component`, not a vendored one.
- `@react-carburetor/core/lint` has no runtime dependency on React at all.

`useComputedValue` returns the live value from `computed.get()`; unlike
`useCarburetorValue` and `useResourceValue`, it does not return a detached, versioned selector
result. Mutable/native results may retain identity across updates, so memoized children should
receive scalar or detached selector projections.

## Sharing state across copies of the library

Two copies of the library sharing one process — a duplicated install, a monorepo that failed to
dedupe, or the same install loaded through both its CJS and ESM builds — used to each build their
own `CarburetorContext`, update batch, update wave and `getUid()` counter. A
`ScopedAntiHookComponent` bound to one copy's context read `null` under a `<CarburetorProvider>`
built by another, a `transaction()` or `Computed` spanning two copies could batch a write
incorrectly, and two copies minting the same uid could drop one another's settlement or steal
one another's subscription.

These values are now looked up through a shared registry keyed by
`globalThis[Symbol.for('react-carburetor/v1/<name>')]`: the first copy to ask creates the value,
every later copy or module format gets the same one back.

| Shared | Why |
|---|---|
| `CarburetorContext` | `contextType` reads the right scope regardless of which copy rendered the provider. |
| Update batch | `transaction()` batches writes to stores built by any copy, not just the caller's own. |
| Update wave | A `Computed` that defers its settlement is drained regardless of which copy created it. |
| Invalidation edges | Closes a narrow gap: a computed depending on a computed from another copy still gets notified when the inner one fails. |
| `getUid()` counter | Ids from different copies never collide. A collision is not cosmetic: `UpdateWave.defer(uid, settle)` and `Carburetor.subscribe(cb, {id})` both key a registration by uid, so two copies minting the same id would drop one copy's settlement or steal its subscription. |
| `carburetorToken` claimed names | The duplicate-name check sees a name claimed by any copy, not just its own. |
| Read-view identities and raw targets | A selector in one copy can detach another copy's tracked read proxy together with its raw Map key without losing aliases; safely copied foreign plain views do not become live escapes. |
| Patch opaque marker | Immutable `Symbol.for('react-carburetor/v1/patch-opaque')` identifies opaque writes across module formats. Own-property presence travels separately from arbitrary payload values. |

Not shared, by design: the `diagnostics.setEnabled` flag (cosmetic), and store-owned tracking caches
that are only reached through their store. The read-view identity/raw-target `WeakMap` is shared:
a hook, watcher or class selector can consume a store constructed by another module format.
The opaque patch marker uses a versioned `Symbol.for` identity, not a mutable registry slot.
`IWritePatch.previousExists` and `nextExists` are required booleans: no state value, including
any symbol or own `undefined`, is reserved to mean absence.

The registry key is versioned (`v1`) on purpose: a future breaking change to what's shared ships
under a new version, so an old and a new copy simply fail to find each other's entry and fall
back to today's per-copy behavior instead of crashing on a shape mismatch.

**Development diagnostic.** When a later call disagrees with the entry already registered — a
different copy, or (for `CarburetorContext` specifically) a different React identity — one
warning fires per value, once:

> two copies of @react-carburetor/core share this process for "\<name>" — a duplicated install, or the
> package loaded through two different module formats at once. Dedupe the install, or make sure
> only one module format is loaded.

If the two copies are also bound to different React installs, a second sentence is appended:

> The copies also imported different React modules — align them to one React install.

This diagnostic, like the rest of the library's development-only checks, is stripped from
production builds.

## Duplicate React installs

The shared registry above only compares copies of *this* library — it has nothing to compare
against when there is exactly one copy of `@react-carburetor/core` in the process, even if that one
copy's own `react` resolution differs from your app's (for example a nested `react` under
`node_modules/@react-carburetor/core/node_modules/react`). That shape is the generic, well-known
"two React copies" hazard, and it can't be detected from inside a single call site — symptoms are
the usual ones for that hazard: a hook throwing "Invalid hook call", a `<Context>` not
propagating, or an `instanceof` check failing silently.

**Diagnosing:**

- npm — `npm ls react` (add `--all` in a large tree) shows every resolved path and version.
- pnpm — `pnpm why react` shows the same, across the workspace.

**Fixing:**

| Tool | Fix |
|---|---|
| npm | `npm dedupe` collapses compatible duplicates; a flat, hoisted `node_modules/react` is the goal. |
| pnpm | A top-level `pnpm.overrides` pinning `react`/`react-dom` to one version forces every dependency to resolve the same copy; run `pnpm dedupe` after changing it. |
| Vite | `resolve.dedupe: ['react', 'react-dom']` in `vite.config`. |
| webpack | A `resolve.alias` pointing `react`/`react-dom` at one physical path pins every import regardless of how many `node_modules` trees resolve them. |
| Monorepo | Keep one `react` version range across every workspace package — hoisting failures are the most common real-world source of this hazard. |

**`npm link` caveat.** A linked package resolves bare imports through its own real path first, so
a linked `@react-carburetor/core` can pick up its own `devDependency` react instead of your app's.
Prefer `npm install <path>` or a `file:` dependency over `npm link` for local testing; if you do
link, link `react` from your app into the library too.

## React Server Components

The client-facing class chain, provider/context, and all three interop hooks
(`useCarburetorValue`, `useComputedValue`, and `useResourceValue`) carry `"use client"`. Server-side
engine and tooling exports remain importable without evaluating client-only React APIs. The barrels
have no directive: the RSC bundler follows their re-exports to the marked files; a client boundary
cannot `export *`.

What this gives a Server Component:

- it can import from `@react-carburetor/core` — a store or cache used on the server — without
  evaluating `createContext` or `React.Component` against the `react-server` build, which does
  not have them;
- a client export it references arrives as a client reference, so a mistake surfaces as React's
  own boundary error instead of `createContext is not a function`.

What stays yours:

- a component extending `AntiHookComponent` or `ScopedAntiHookComponent` lives in your own
  `"use client"` file — the base class is a client reference on the server and cannot be extended
  there;
- `CarburetorProvider` takes a `CarburetorScope`, a class instance, which cannot cross from a
  Server Component as a prop; create the scope inside a client component:

<!-- example:file examples/readme/App/Stores.tsx#doc -->
```tsx
'use client';

export class Stores extends React.Component<{children: React.ReactNode}> {
    private readonly scope = new CarburetorScope();

    render() {
        return <CarburetorProvider scope={this.scope}>{this.props.children}</CarburetorProvider>;
    }
}
```

A store created in a Server Component and a store created in a client module are two separate
instances in two module graphs; server data reaches the client through `scope.dehydrate()` /
`hydrate()`, not by sharing the object.

## Known limitations

**HMR, in this repository's own dev loop only.** Hot-reloading the library's own source
re-evaluates the shared-registry module and mints a new per-module identity, so the next reload
after a source edit logs one harmless "two copies… a duplicated install" message even though
there is exactly one real copy — the shared objects built before the reload stay the ones handed
out. This is specific to hot-reloading `@react-carburetor/core`'s own sources; a consumer's app
hot-reloading its own components never re-evaluates `@react-carburetor/core`'s modules.

## How compatibility is tested

- CI's **Library on React 18** job swaps `react`/`react-dom` to exactly 18.3.1 in the root and demo
trees, builds, then runs `rstest` only for `__tests__/Engine` and `__tests__/Demo` (not the full
internal suite).
- `npm run test:consumers` (CI's **Consumer matrix** job) tests the *published tarball*, not repo
  source: it packs the library with `npm pack`, then for each of React 18.3.1 and 19.3.0 crossed
  with npm and pnpm, installs it into a fresh consumer project — 4 installs, each reused for both
  an ESM and a CJS cell, 8 cells total. Each cell:
  - typechecks the fixture consumer against its own `react`/`@types/react`, including
    `useCarburetorValue`, `useComputedValue` and `useResourceValue`;
  - compiles and renders it through `react-dom/server`, asserting the output and that a
    captured instance is `instanceof` that cell's own `React.Component`.

  One further check reuses an installed cell to `require()` its CJS build and `import()` its ESM
  build in the same process, and asserts the development diagnostic above fires with the
  expected wording.

  The last cells build a Next.js App Router app (Next pinned, React 19) on the same tarball, once
  with Turbopack and once with webpack: a server page imports the package barrel next to two
  `"use client"` subtrees — a connected component, and a provider with a scoped component,
  `useCarburetorValue` and `useComputedValue` — and the prerendered page must contain every
  subtree's output.
- A unit test (`__tests__/Engine/ClientDirective.test.ts`) derives the client set from the sources
  — modules with a value import from `react`, plus everything importing one, barrels excluded —
  and checks that exactly those modules start with the directive, in the sources and in all four
  builds; the production minifier drops it unless configured not to.
