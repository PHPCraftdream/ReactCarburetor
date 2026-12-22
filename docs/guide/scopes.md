# Scopes and per-request stores

Store instances per request or screen, server rendering and disposal.

## Per-request stores

A module-level singleton is shared by every request on a server, which leaks one user's state
into another's render. A scope creates the instances per request instead, and components
resolve them through context — no hooks involved.

<!-- example:file examples/readme/App/Ssr.tsx -->
```tsx
import {renderToString} from 'react-dom/server';
import {hydrateRoot} from 'react-dom/client';
import {
    CarburetorProvider,
    CarburetorScope,
    ScopedAntiHookComponent,
    ResourceCache,
    carburetorToken,
} from '@react-carburetor/core';
const loadUser = async (id: string): Promise<{name: string}> => ({name: `User ${id}`});
const userToken = carburetorToken(
    () => new ResourceCache(loadUser, {ttl: 30_000}),
    'ssr-example-users',
);
class UserScreen extends ScopedAntiHookComponent {
    render() {
        const cache = this.resolve(userToken);
        const user = this.useResource(cache, 'a1');
        return <span>{user.data?.name ?? 'Loading…'}</span>;
    }
}
const tree = (scope: CarburetorScope) => <CarburetorProvider scope={scope}><UserScreen/></CarburetorProvider>;
export async function renderRequest() {
    const scope = new CarburetorScope();
    await scope.get(userToken).load('a1');
    const markup = renderToString(tree(scope));
    const payload = JSON.stringify(scope.dehydrate()).replace(/</g, '\\u003c');
    return {markup, payload};
}
export function hydratePage(container: HTMLElement, payload: string) {
    const scope = new CarburetorScope();
    scope.hydrate(JSON.parse(payload) as Record<string, unknown>);
    return hydrateRoot(container, tree(scope));
}
```

The server calls `renderRequest` per request, inserts `markup` in the root, and sends `payload` as a JSON data script (already escapes `<`). The client calls `hydratePage(root, payloadScript.textContent)`. Both bundles use the same module token; preloading is explicit because `renderToString` does not await. `scope.hydrate` uses `fromJSON`/`restore`.

`dehydrate` covers every carburetor the scope actually created; `hydrate` without a token list
applies the payload lazily — each token's state is installed on its first `get`, and tokens without
payload state are simply created on demand. The `hydrate(state, tokens)` form stays for eager
installation of the listed tokens. The token's name is
what the two sides match on, so the same token must be declared with the same name in the server
and client bundles — the two module graphs can otherwise run in any order, and a counter-based
id would not survive the trip. Two tokens in one process may not share a name, and in the token-list form a payload key
no token claims is reported in development; in the form without a list such keys are simply
left unused. A single store can also be seeded directly with
`scope.set(token, carburetor)`.

A `ScopedAntiHookComponent` resolves a token with `this.scoped(token)` — `this.resolve(token)`
delegates to it — so a subclass can override `scoped` to reroute every resolution.

`scope.dehydrate()` returns a detached copy for plain-tree data: plain objects and arrays are
copied, while native `Map`/`Set`/`Date` leaves and class instances are carried by reference — the
same shared-reference limits `store.snapshot()` documents. When the payload is serialized right
away — the usual server case — `scope.toJSON()` produces the same JSON in one pass without the
copy, at about half the cost.

## Scopes and lifetimes

A scope owns every distinct store created or installed, including replaced instances, and disposes
in reverse ownership order. Factories receive the scope (`() => T` remains compatible), allowing
related stores to resolve dependencies without module singletons; named cycles throw. Hydration can
be eager for selected tokens or lazy on first `get`. After scope disposal, `get`, `set`, and
`hydrate` throw. Providers expose the supplied scope only: they do not own or dispose it, and nested
providers do not fall back to a parent.

A child created with `parent.child(localTokens)` owns those token ids. Its local factories receive
the child; other reads delegate to and cache parent values. Child `set()` shadows locally, `has()`
reports local instances, and child hydration/dehydration is local. A child disposes only its own
values; parent disposal visits living children in reverse creation order before parent values.
`CarburetorChildScope` requires a parent provider, renders nothing during SSR and before mount,
creates the owned scope after mount, and disposes it on unmount. Keep `tokens` stable for the
component lifetime; to switch scope lifetimes, remount the boundary with a different React `key`.

Stores expose public `dispose(): void`; after disposal `update`, `emitUpdate`, `watch`, and resource `load`, `refresh`, and `suspend` throw `Carburetor: store has been disposed` before loader invocation or request creation (a `ResourceCache.refresh` whose own abort of the previous request disposes the store returns a promise rejected with that error instead);
while pending notifications are silent and existing subscriptions remain until owners unsubscribe.
Subclasses use protected `signal: AbortSignal` and
`after(ms: number, task: () => void): TDisposer`; both are lazy and cleaned up on disposal.
`after` throws after disposal to catch use beyond the store lifetime. Override `didDispose(): void`
for subclass cleanup and call `super.didDispose()`. Raw references obtained through `getData()`
cannot be revoked after disposal.

<!-- example:file examples/readme/App/ChildScope.tsx -->
```tsx
import React from 'react';
import {CarburetorChildScope, CarburetorScope, carburetorToken} from '@react-carburetor/core';

const serviceToken = carburetorToken(() => ({name: 'shared'}), 'example/shared');
const panelToken = carburetorToken(owner => ({service: owner.get(serviceToken)}), 'example/panel');

export function createPanel(): {scope: CarburetorScope; dispose: () => void} {
    const root = new CarburetorScope();
    const scope = root.child([panelToken]);
    scope.get(panelToken);
    return {scope, dispose: (): void => root.dispose()};
}

/** A screen whose panel lives in a child scope and is disposed when the screen unmounts.
 *
 * @param props - the screen content
 * @param props.children - rendered inside the child scope
 */
export function Screen({children}: {children: React.ReactNode}): React.ReactElement {
    return <CarburetorChildScope tokens={[panelToken]}>{children}</CarburetorChildScope>;
}
```

Render the returned `element`; the caller owns its lifetime and calls `dispose()` when closing the
screen. No React effect owns scope disposal, avoiding StrictMode effect-replay disposal.

<!-- example:file examples/readme/App/ScopeLifetime.tsx -->
```tsx
import React from 'react';
import {CarburetorProvider, CarburetorScope, carburetorToken, Carburetor} from '@react-carburetor/core';

const tick = (draft: {ticks: number}): void => {
    draft.ticks += 1;
};

class ClockStore extends Carburetor<{ticks: number}> {
    public constructor() { super({ticks: 0}); }

    public start(): void {
        this.after(1000, () => this.update(tick));
    }
}

interface IScreenLifetime {
    element: React.ReactNode;
    dispose: () => void;
}

const clockToken = carburetorToken(() => new ClockStore(), 'screen/clock');
const gameToken = carburetorToken(owner => ({clock: owner.get(clockToken)}), 'screen/game');

/** Creates a screen scope and returns its provider element and owner-controlled disposer.
 *
 * @param children - the screen content to provide the scope to
 */
export function createScreen(children: React.ReactNode): IScreenLifetime {
    const scope = new CarburetorScope();
    scope.get(gameToken).clock.start();
    return {
        element: <CarburetorProvider scope={scope}>{children}</CarburetorProvider>,
        dispose: (): void => scope.dispose(),
    };
}
```
