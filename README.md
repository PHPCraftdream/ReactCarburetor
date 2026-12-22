# React Carburetor

[![CI](https://github.com/PHPCraftdream/ReactCarburetor/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/PHPCraftdream/ReactCarburetor/actions/workflows/ci.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](LICENSE)
[![React 18 and 19](https://img.shields.io/badge/React-18%20%7C%2019-61dafb.svg?logo=react)](#install)
[![npm](https://img.shields.io/npm/v/@react-carburetor/core.svg)](https://www.npmjs.com/package/@react-carburetor/core)

State lives outside the React tree. Class components read it directly, and each component
subscribes to **exactly the fields it read** — so a write wakes only the components that
actually depend on it. The core API needs no hooks and no memoization: path-precise
subscriptions avoid unnecessary re-renders without dependency arrays, so the unnecessary
re-renders are never created in the first place.

<!-- example:file examples/readme/Counter.tsx -->
```tsx
import {AntiHookComponent, Carburetor, bind} from '@react-carburetor/core';

const incrementBy = (draft: {value: number}, step: number): void => {
    draft.value += step;
};

class CounterCarburetor extends Carburetor<{value: number}> {
    @bind
    inc(): void {
        this.update(incrementBy, 1);
    }
}

const counterCarburetor = new CounterCarburetor({value: 0});

export class Counter extends AntiHookComponent {
    public render() {
        const {value} = this.useCarburetor(counterCarburetor);

        return <button onClick={counterCarburetor.inc}>{value}</button>;
    }
}
```

[Install](#install) · [Core ideas](#core-ideas) · [Guide](#guide) · [Trade-offs](#trade-offs) ·
[API reference](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/api-reference.md) · [Examples](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/examples/README.md) · [FAQ](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/faq.md) ·
[Lint rules](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/rules.md) · [Contributing](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/CONTRIBUTING.md) · [Security](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/SECURITY.md) ·
[Code of Conduct](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/CODE_OF_CONDUCT.md)

## Install

```bash
npm install @react-carburetor/core
```

React 18 or 19 is a peer dependency (optional: only the main entry and `/interop` load it). The package ships ESM and CommonJS, each in a normal build
and in a pre-stripped production build that the `production` export condition selects. See
[docs/troubleshooting.md](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/troubleshooting.md) for common issues and diagnostic guidance.

The advertised range is `^18.0.0 || ^19.0.0`; the test suite and the demo app are exercised
locally and in CI against React 19.3. CI also runs the Engine and Demo suites against React
18.3.1; no tests are excluded within those suites, but Plugin, Native and Tooling suites are not
run in that compatibility job. 18.3.1 is the newest of the 18.x line; the range's `18.0.0` floor
and the point releases between are not separately exercised — a coverage gap, not a report that
they fail.

The engine alone — stores, `computed`, resource caches, scopes, `persist`, history — is also a
separate entry point that never loads React: `import {Carburetor, computed} from
'@react-carburetor/core/engine'`. Use it on a server, in a CLI or a worker, or as the base of an
adapter for another UI library; it is the main entry minus the component base classes, `bind`, and
the scope context, provider and child boundary, and the classes are the same objects, so the two
entries can be mixed. React is an optional peer dependency for that reason: install it when you use
the main entry or `/interop`. [Without React](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/integration.md#without-react) shows a renderer built on it.

The native linter and its `carburetor-lint` command are a separate, optional package:

```bash
npm install --save-dev @react-carburetor/lint
```

It installs the one compiled binary that matches your machine; see
[the binary and the bridge](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/linting.md#the-binary-and-the-bridge).

### Requirements

Node.js 24 or newer is required (the package engines floor; CI installs the packed package on 24.0.0,
on the newest 24 and on the newest Node release, as CommonJS and as ESM). `WeakRef` and `FinalizationRegistry` are required in
the browser: Chrome 84+, Firefox 79+, or Safari 14.1+. Neither they nor `AbortController` are
polyfilled by the library.

`@types/react` is an optional peer, `^18.0.0 || ^19.0.0`: a TypeScript project sees a warning
only on a real version mismatch, and a plain-JS project needs nothing. See
[`docs/react-compatibility.md`](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/react-compatibility.md) for how the library binds to the
consumer's own React, what a duplicate-React install looks like, and how compatibility is tested.

With React Server Components (Next.js App Router), components and hooks ship as `"use client"`
modules while stores, caches and scopes stay importable on the server; your own components that
extend `AntiHookComponent` still live in a `"use client"` file. Details are in the same document.

Async resources and store lifecycle signals require a global `AbortController`, which Node and
supported browsers provide. An embedded runtime that lacks it must install a compatible
`AbortController` before using those APIs; the library has no fallback. When a loader passes its
signal to `fetch` or another runtime API, that API must accept the controller's signal.

### Development and production builds

Development diagnostics are removed when your bundler (or its define configuration) substitutes the
literal `process.env.NODE_ENV` expression with `"production"`. Without a bundler, set
`globalThis.process = {env: {NODE_ENV: 'production'}}` before importing the library; use a dynamic
`import()` after setting it, since static imports run before the assignment.

## Why

The usual React model keeps state inside the tree, so changing it re-renders a subtree, and
you spend your time fighting that: dependency arrays, `memo`, `useCallback`, selector
libraries, auto-memoizing compilers. Those are all mitigations for re-renders that the model
generates by design.

React Carburetor removes the generator instead. State sits in a plain class outside React.
A component reads what it needs, that read becomes its subscription, and a write invalidates
only the intersecting paths.

## Core ideas

### A read is a subscription

`this.useCarburetor(store)` returns tracked, read-only data. Every field a render touches is recorded
as a path (`value`, `items.a1.title`), and those paths are the component's subscription: no selector,
no dependency array. Reads may stand behind a condition or in a loop.

A write wakes a reader when one path equals or contains the other:

| read path            | write `items.a1.title` | add or delete `items.a3` | write `orderIds` |
|----------------------|------------------------|--------------------------|------------------|
| `items.a1.title`     | wakes                  | —                        | —                |
| `items` (enumerated) | —                      | wakes                    | —                |
| `orderIds.0`         | —                      | —                        | wakes            |

Writing the same value wakes nobody, and replacing an object wakes only the readers of the fields that
differ. The details are in [Precise invalidation](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/stores.md#precise-invalidation).

### Writes go through the store's methods

Hand `this.update` a module-level mutator and its arguments. It writes to a draft and publishes the
changed paths in one step:

<!-- example:file examples/readme/Core/TodoStore.ts#renameTodo -->
```ts
const renameTodoItem = (draft: ITodoList, id: string, title: string): void => {
    draft.items[id].title = title;   // records the changed path: items.<id>.title
};

export class TodoCarburetor extends Carburetor<ITodoList> {
    public renameTodo(id: string, title: string): void {
        this.update(renameTodoItem, id, title);   // publishes it to the readers of that path
    }
}
```

`@action` groups several draft writes of one method, and `transaction` groups writes across stores. See
[Stores](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/stores.md).

### A parent re-render does not cascade

`AntiHookComponent` compares props and state one level deep, the bail-out `React.memo` gives function
components. That makes handler identity matter, and `@bind` keeps it stable without moving the method
off the prototype:

<!-- example:file examples/readme/Core/Bind.tsx#bind -->
```tsx
class TodoRow extends AntiHookComponent<IProps> {
    @bind
    protected onToggle(): void {
        todoCarburetor.toggle(this.props.id);
    }

    public render() {
        return <button onClick={this.onToggle}>toggle</button>;
    }
}
```

A list passes each row an id, and the row reads the store itself, so an edit re-renders one row. See
[Class components](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/components.md) for `connect()`, `connectSelection()` and children that are not
store-aware.

### Derived values recompute only when an input they read changed

<!-- example:file examples/readme/Computed/ActiveCount.tsx#activeCount -->
```tsx
const isNotDone = (item: {done: boolean}): boolean => !item.done;

export const activeCount = computed<number>((read) => {
    const {items} = read(todoCarburetor);
    return Object.values(items).filter(isNotDone).length;
});
```

<!-- example:file examples/readme/Computed/ActiveCount.tsx#useComputed -->
```tsx
render() {
    return <span>{this.useComputed(activeCount)}</span>;
}
```

Subscribers wake only when the result changed. See [Derived values](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/derived.md).

### Effects are methods with names

Override `useEffects`. Whatever an effect returns is its cleanup, and an effect that a later pass does
not declare is cleaned up, so declarations may be conditional:

<!-- example:file examples/readme/Core/UseEffects.tsx#useEffects -->
```tsx
export class TodoApp extends AntiHookComponent<ITodoProps> {
    protected useEffects(): void {
        this.useEffect('loadData', () => { void this.props.carburetor.loadData(); }, [this.props.carburetor]);

        this.useEffect(
            'channel',
            () => {
                const socket = connect(this.props.channel);
                return () => socket.close();
            },
            [this.props.channel]
        );
    }
}
```

An effect that follows store data uses `useStoreEffect` instead of a dependency; see
[Effects without hooks](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/components.md#effects-without-hooks).

### Async answers are state

A `ResourceCache` keeps one entry per argument list, shares a request between identical calls, and
refetches a stale entry after the commit that read it:

<!-- example:file examples/readme/Resources/UserPage.tsx#userBadge -->
```tsx
interface User {
    id: string;
    name: string;
}

const users = new ResourceCache<User, [string]>(async (id, signal) => {
    const response = await fetch(`/api/users/${id}`, {signal});
    if (!response.ok) throw new Error(`User request failed: ${response.status}`);
    return response.json() as Promise<User>;
}, {ttl: 30_000, maxEntries: 200});

export class UserBadge extends AntiHookComponent<{id: string}> {
    @bind
    private retry(): void {
        void users.refresh(this.props.id);
    }

    public render() {
        const user = this.useResource(users, this.props.id);
        if (user.isIdle || user.isPending) {
            return <span>Loading…</span>;
        }
        if (user.isError) {
            return (
                <span role="alert">
                    {user.error}{' '}
                    <button onClick={this.retry}>Retry</button>
                </span>
            );
        }
        return (
            <span>
                {user.data?.name}
                {user.refreshing ? ' (refreshing)' : ''}
                {user.error ? <button onClick={this.retry}>Retry</button> : null}
            </span>
        );
    }
}
```

`this.suspendResource(users, id)` is the Suspense form. Retries with backoff, refetch on focus,
pagination and normalisation are deliberate non-goals. See [Async resources](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/resources.md).

## Trade-offs

What people who built with it found in the way, and what to do about each.

- **The linter shapes the code.** Every rule switched on means a lot of small, single-purpose code.
  The recommended preset is the intended setting: the hazard rules on, the house-style rules
  (`one-export-per-file`, `max-line-length`, `require-tsdoc` and the rest of
  [Lint rules](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/linting.md)) off. Turn the style rules on only if you want that style. This
  repository also limits every directory to seven entries, but that is its own layout check
  (`scripts/checks/checkLayout.mjs`), not a lint rule: nothing in the package limits directory size.
- **No functions in render makes JSX longer.** A closure in `render` is a new function every pass,
  so the child it is handed to sees a changed prop and re-renders, and the collector has more to
  do. Lists are where it shows: instead of `items.map(item => <Row onPick={() => pick(item.id)} />)`,
  render one child component per item and give it the data it needs as props
  ([Passing connected data to children](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/components.md#passing-connected-data-to-children)); the child handles
  its own events with a `@bind` method ([Handlers that survive the gate](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/components.md#handlers-that-survive-the-gate-bind)).
  Pure helpers move to module functions that take one parameter object. It is more code to write,
  and less work on every render; `no-function-in-render` is a warning, so a spot where it does not
  pay can stay as it is.
- **The bridge used to have rough edges.** Per-rule options go in the rule's own entry
  (`["error", {...}]`) through oxlint and ESLint as on the CLI, and `no-parent-import` switched on
  without `roots` says so instead of staying silent
  ([docs/rules.md](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/rules.md)). The
  allocation and disposal rules do not report code inside `describe`/`it`/`before*` callbacks, so
  test files need no `overrides` for them.
- **Effects on store data need their own primitive.** `useEffects` runs after the commit, where a
  read is not tracked: a dependency taken with `getData()` is only compared again when something
  re-renders the component, which is why it seemed to need the same field read in `render` as well.
  `useStoreEffect(name, store, select, effect)` watches the selection instead, so the field is read
  once and the effect follows the store, not the renders
  ([Effects without hooks](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/components.md#effects-without-hooks)); `no-store-read-in-effect-deps` points out the
  old pattern.
- **It is young.** The version is `0.x`: a minor release may change behavior, and the
  [changelog](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/CHANGELOG.md) says what. Pin the minor you test against
  (`~0.4.0`). If your installs require a minimum release age (pnpm `minimumReleaseAge`, npm
  `--before`), a fresh release is refused for that long: wait, or exempt the `@react-carburetor`
  scope. The ecosystem is small; the engine has no runtime dependencies of its own to wait for.
- **`no-module-level-store` is not for client-only applications.** It is off in the recommended
  preset because a module-level store is the right pattern there. Turn it on when the same code
  renders on a server, where a module-level store is shared between requests; that is when
  [per-request stores](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/scopes.md#per-request-stores) and a scope earn their ceremony.
- **The gain grows with the data.** A screen of a few dozen cells re-renders cheaply either way. The
  precise subscriptions show on large tables with live updates, streaming data, and long sessions
  on slow devices, where a write wakes the few components that read it and nothing else.

## Guide

| Topic | What is there |
|---|---|
| [Stores](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/stores.md) | Draft writes, actions, transactions, path precision, schedulers, one-off events, diagnostics |
| [Class components](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/components.md) | `connect`, `connectSelection`, the props gate, `@bind`, effects |
| [Derived values](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/derived.md) | `computed`, equality, lists |
| [Async resources](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/resources.md) | `ResourceCarburetor`, `ResourceCache`, Suspense |
| [Scopes and per-request stores](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/scopes.md) | Server rendering, hydration, store lifetimes |
| [Tooling](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/tooling.md) | DevTools, `persist`, undo/redo, `watch` |
| [Testing your code](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/testing.md) | Stores without React, fake clocks, component tests |
| [Beyond class components](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/integration.md) | The hooks interop, and the engine without React |
| [Lint rules](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/linting.md) | The native linter, the oxlint and ESLint bridge, functional CSS classes |
| [API overview](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/api.md) | Members of the main classes; the full list is the [API reference](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/api-reference.md) |
| [Caveats](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/docs/guide/caveats.md) | What counts as state, native values, limits of render consistency |

## Demo

The `lib/` folder contains a Todo app built on the library (React 19, Rsbuild, Tailwind).
Each row shows its own render counter, so you can watch precise invalidation at work: edit
one todo and only that row's counter moves. It uses the library's features where an app would
need them — scoped stores, async resources and a cache, computeds, selections, transactions,
undo/redo, persistence and throttling; [lib/README.md](https://github.com/PHPCraftdream/ReactCarburetor/blob/master/lib/README.md) maps
each feature to the file that uses it.

```bash
cd lib
npm ci
npm start
```

## Development

```bash
npm ci
npm run build       # Rslib: ESM + CJS, plus pre-stripped production outputs, dts via tsgo
npm run typecheck   # TypeScript 7
npm run lint        # oxlint with type-aware rules; requires the native binary (see CONTRIBUTING.md, "Getting started")
npm test            # Rstest + @testing-library/react

npm run bench -- --only match-precision   # path matching, against the built output
```

The perf gate suite lives outside the test suite on purpose: the test run has to stay fast
enough to be run on every change. Its manifest and rules are described in `perf/README.md`.

## License

Dual-licensed as `MIT OR Apache-2.0`: choose either license (see [LICENSE](LICENSE)):

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
- MIT license ([LICENSE-MIT](LICENSE-MIT))

Unless you explicitly state otherwise, any contribution intentionally submitted for
inclusion in this project by you, as defined in the Apache-2.0 license, shall be dual
licensed as above, without any additional terms or conditions.
