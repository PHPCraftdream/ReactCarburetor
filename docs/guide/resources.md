# Async resources

`ResourceCarburetor` for one answer, `ResourceCache` for many.

`ResourceCarburetor` turns a promise into state with an explicit status, request
deduplication and cancellation:

<!-- example:file examples/readme/Resources/Resource.ts#profile -->
```ts
const parseProfile = (response: Response): Promise<IProfile> => response.json();

export const profile = new ResourceCarburetor<IProfile, [{id: string}]>(
    ({id}, signal) => fetch(`/api/profile/${id}`, {signal}).then(parseProfile)
);

await profile.load({id: 'a1'});   // EResourceStatus.Pending -> Success | Error
```

The status is an enum, `EResourceStatus`, not a bare string, so a typo in a comparison is a
compile error rather than a branch that never runs. Four derived boolean flags — `isIdle`,
`isPending`, `isSuccess`, `isError` — mirror it: exactly one is true and matches `status`, and
they live in the data itself, so they are serializable and readable through `getData()`,
selectors and copies:

<!-- example:file examples/readme/Resources/Resource.ts#isError -->
```ts
if (profile.getData().isError) {
    // handle the error state
}
```

The flags are always derived from the authoritative `status`: `restore()`, `fromJSON()`, cache
hydration and `persist` recompute them and ignore stored values, and a restored `Pending` without a
live request is normalized to `Idle`. Subscriptions track them per field — a component that
reads only `isError` is not re-rendered by a `Pending` → `Success` transition.

Concurrent loads with the same arguments share one request; a load with different arguments
aborts the previous one. The state stays serializable — the failure is stored as a message,
with the original rejection available through `getLastError()`. A `setData` replacement that
swaps in a distinct state object reconciles the raw rejection before subscribers run; it cannot
satisfy `suspend(oldArgs)` — that read starts the loader again.

It also works under Suspense, which class components support by throwing the pending promise:

<!-- example:file examples/readme/Resources/Suspend.tsx#suspend -->
```tsx
render() {
    const view = this.useCarburetor(profile);

    return <ProfileCard profile={profile.suspend({id: 'a1'})} refreshing={view.isPending}/>;
}
```

The subscription covers exactly the fields the render reads off the `useCarburetor`
result — here `isPending` — so a later `refresh()` that publishes a new answer wakes
the component again. A call whose result is never read registers no field reads
and would not wake.

While the request is in flight the nearest `<Suspense>` fallback shows; a failure is rethrown
so the nearest error boundary handles it. In a class component, `this.suspendResource(cache, ...args)`
is the one-call Suspense read: it subscribes and returns the entry's data, suspending while it loads
and rethrowing on failure; `suspend()` stays for non-component use.

A stale-but-present answer is not a miss for `suspend()`: it serves the stored answer and
revalidates in the background instead of suspending again.

## Cached resources

Both resource classes expose the same three handles, usable directly from an event handler
(they are bound to their instance and drop an incoming event argument):

| handle | meaning |
|---|---|
| `load(...args)` | Loads only when nothing usable is stored for the key of `args`. |
| `refresh(...args)` | Always requests, even when the key already has a value. An in-flight request for the key is restarted; the earlier handle promise settles with the new request's outcome. |
| `clear()` | Cancels requests, drops stored answers, status back to `Idle`. |

Loader arguments are variadic `(...args, signal)` and the second generic is the argument tuple:
`new ResourceCarburetor<User, [id: string]>(...)`; a loader without a signal parameter is accepted
by the second overload. Known edge: a first parameter typed `unknown`/`any` is taken for the
signal, so such a resource needs the explicit form `new ResourceCarburetor<T, [unknown]>(...)`.
Loader arguments must be fixed-length and required (no optional, default-value or variable rest
members): the runtime appends the signal right after the arguments, so a bare `load()` would hand
the signal to an optional argument. When the argument tuple is inferred, TypeScript rejects
default-value parameters; optional and rest members are a rule rather than a compile error, and with
explicit generics even an optional member is accepted — the runtime still appends the signal after
the arguments, so prefer the explicit `id: string | undefined` form. Call `load(undefined)` in that
case; trailing `undefined` arguments still do not split keys.

The `key` option — `(...args) => string | number` at construction — decides which calls share an
answer; without it the default key matches 0- and 1-argument resources as before. `ResourceCarburetor`
also accepts `ttl` and `maxEntries`: past `ttl` a stored answer is stale and the next handle call
requests again, and `maxEntries` bounds the total number of stored answers across keys — the least
recently used answers are dropped past it. The defaults: answers stay fresh for 30 s and the memory
keeps at most 100 answers unless configured otherwise.

Click-to-switch needs one store and one call: a `@bind` method calls `load(id)` and the component
reads the store in `render()` — no selection carburetor in between. The full component is
[examples/api/resources/resource-carburetor/click-switch.tsx](../../examples/api/resources/resource-carburetor/click-switch.tsx);
for a resource without parameters the bound handle itself sits in `onClick`.

`ResourceCarburetor` holds one value. An API layer needs many — the same loader called with different
arguments, each answer worth keeping — which is what `ResourceCache` is:

<!-- example:file examples/readme/Resources/UserPage.tsx -->
```tsx
import React, {Suspense} from 'react';
import {
    AntiHookComponent,
    ResourceCache,
    bind,
} from '@react-carburetor/core';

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

class SuspendingUser extends AntiHookComponent<{id: string}> {
    public render() {
        const user = this.suspendResource(users, this.props.id);
        return <span>{user.name}</span>;
    }
}

class UserBoundary extends React.Component<
    {children?: React.ReactNode},
    {message: string | undefined}
> {
    state = {message: undefined as string | undefined};

    static getDerivedStateFromError(error: unknown) {
        return {message: error instanceof Error ? error.message : String(error)};
    }

    @bind
    private retry(): void {
        users.invalidate('a1');
        this.setState({message: undefined});
    }

    render() {
        if (this.state.message !== undefined) {
            return (
                <div role="alert">
                    {this.state.message}
                    <button onClick={this.retry}>Retry</button>
                </div>
            );
        }
        return this.props.children;
    }
}

export const UserPage = () => (
    <UserBoundary>
        <Suspense fallback={<span>Loading…</span>}>
            <SuspendingUser id="a1" />
        </Suspense>
    </UserBoundary>
);
```

`suspend()` itself does not subscribe to later updates: reading `data` off the `useResource` result is what keeps `SuspendingUser` re-rendering when a background `refresh()` lands a new answer for the entry.

To use explicit status handling instead, export `UserBadge` or render it in its own tree.

Primitive argument keys and paths use a bounded LRU memo (`keyCacheSize`, default 4096 records),
separate from the data-entry limit — see [docs/promise-cache.md](../promise-cache.md)
for the details and tradeoffs.

`clear()` drops every entry and cancels every in-flight request in one publication (it replaces
the removed `forgetAll()`); `forget(args)` still removes a single entry.

`useResource` subscribes the component to the fields of that one entry it actually reads — `data`,
`status`, `refreshing` and so on — so another user's answer arriving does not re-render this badge, and
a reader that shows only `data` is not re-rendered for every bookkeeping field the cache updates beside
it. A stale entry is refetched **after** the commit, never during render — a write from render would
notify subscribers mid-render.

`resourceState(status, data?, error?)` derives the flag view from the raw state fields: the four
status flags plus `isLoading` (true while the state is Idle or Pending and no data has landed yet)
and `refreshFailed` (a Success whose error is set — a failed refresh). Reading `view.status`,
`view.data` and `view.error` through `useCarburetor` is what subscribes the component.

<!-- example:file examples/api/resources/resource-carburetor/click-load.tsx -->
```tsx
import {AntiHookComponent, ResourceCarburetor, resourceState} from '@react-carburetor/core';
import {type JSX} from 'react';

interface Config {
    theme: string;
}

declare function fetchConfig(init?: {signal?: AbortSignal}): Promise<Config>;

// A resource without parameters: TArgs is the empty tuple, and the bound handles
// drop an incoming DOM/React event argument before the loader sees it, so the
// handle itself can sit in `onClick`.
const config = new ResourceCarburetor<Config, []>(
    (signal) => fetchConfig({signal})
);

export class ConfigBadge extends AntiHookComponent {
    render(): JSX.Element {
        const view = this.useCarburetor(config);

        // resourceState derives the flag view from the raw state fields: loading before the
        // first answer lands, refreshFailed after a failed refresh.
        const state = resourceState(view.status, view.data, view.error);

        if (state.isIdle) {
            return <button type="button" onClick={config.load}>Load</button>;
        }
        if (state.isPending) {
            return <span className="spinner">Loading…</span>;
        }
        if (state.isError) {
            // refresh is bound the same way: the event it receives is dropped.
            return <button type="button" onClick={config.refresh}>Retry</button>;
        }
        return <span className="theme">{view.data?.theme}</span>;
    }
}
```

Three decisions are worth knowing because they differ from the hooks libraries:

- **A failed refresh keeps the good data.** The entry stays `Success` with what it had, and the error
  sits beside it, so the interface can show both. Only an entry that never succeeded becomes `Error`.
- **Refreshing does not flash `Pending`.** An entry with data raises `refreshing` instead, because
  there is nothing to show in place of data the user is reading.
- **`invalidate` does not refetch.** It marks entries stale; the ones on screen refetch themselves on
  the next render. A cache of two hundred entries should not fire two hundred requests because one
  mutation succeeded.
- **A saved value needs no refetch.** `setAnswer([id], saved)` installs what the server returned as a fresh
  answer, and cancels an older load of that entry still in flight. Given a function, it builds the answer from
  the current one: `setAnswer(['all'], list => list?.map(replaceSaved))`. `undefined` changes nothing.
- **A group of entries is invalidated by a condition.** For a loader of `(kind, page)`,
  `invalidateWhere(key => Array.isArray(key) && key[0] === 'list')` marks every page of the list stale. With the
  `key` option, `key` is what that option returned.

A failed entry is not retried automatically — that would loop. Call `refresh(args)` to try again,
or `invalidate(args)` / `invalidateAll()` to re-arm mounted readers; their retry starts after
commit, never during render. `suspend(args)` reads per entry: a miss throws the current request,
a failed, non-invalidated Error throws its rejection, and a stale-but-present Success returns its
previous value and starts revalidation in the background. The cache is bounded: entries are dropped
past `maxEntries`, never one with a request in flight or one a component is reading.
`scope.dehydrate()` preserves each entry's `updatedAt` and invalidated state; standalone
serialization uses the cache's own `toJSON()`/`fromJSON()` (wire form) or `snapshot()`/`restore()`
(detached copy). Failure-ownership details and the lifetime semantics are in
[docs/promise-cache.md](../promise-cache.md).

Explicit non-goals, so the shape is clear: no retries with backoff, no refetch on window focus or
interval, no pagination, no normalisation, no optimistic updates. See
[docs/promise-cache.md](../promise-cache.md) for the reasoning behind the key encoding, the lifetime
semantics and the eviction rules.
