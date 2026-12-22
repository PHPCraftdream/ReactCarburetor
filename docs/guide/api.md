# API overview

The members of the main classes. Signatures and contracts of every export are in the [API reference](../api-reference.md).

## `IReadableCarburetor<T>`

Read consumers accept six capabilities: `getUID`, `getVersion`, `getData`, `read`, `subscribe` and
`unsubscribe`. This public interface works with `useCarburetorValue`, class `useCarburetor`,
`connect`/`connectSelection`, and the reader passed to `computed`. A custom adapter need not provide
fake mutation, snapshot or serialization methods. Native `Carburetor` already implements it.

`getData()` is raw untracked data, not a deep-immutability promise. `read(record)` and subscriptions
must honor the source's read/version lifecycle; subscription IDs must be released. `ICarburetor<T>`
extends this readable surface with writes and inspectable tooling. History and persistence still
require their own write/tooling capabilities.

## `Carburetor<T>`

| member                          | description                                                        |
|---------------------------------|--------------------------------------------------------------------|
| `constructor(data, scheduler?)` | Initial data and delivery policy — a scheduler, or `{scheduler}` options (defaults to immediate delivery). |
| `getData(): T`                  | Untracked data, for code outside render.                           |
| `read(record)`                  | Tracked, read-only plain data; every read path goes to `record`.   |
| `setData(data)`                 | Replaces the data (`getData() === data` afterwards) and wakes the readers of what changed; the protected `markAllChanged()` wakes everyone. |
| `snapshot(): T`                 | Copies plain objects/arrays; opaque values stay by reference.      |
| `restore(data)`                 | Installs a snapshot by diffing/copying plain fields; opaque values stay by reference. Owned native history replay preserves its complete graph. |
| `toJSON()` / `fromJSON(value)`  | Type-erased bridge for DevTools and hydration: `toJSON()` is the wire form — live data, no copy (resource stores add the settled key); `fromJSON(value)` installs freshly parsed wire state. A detached copy is `snapshot()`. |
| `watch(select, onChange)`       | Subscribes outside React to a selection: `onChange(next, previous)` runs only when it changes. Returns a disposer. |
| `getVersion(): number`          | Write counter.                                                     |
| `subscribe(cb, options?)`       | Subscribes to every write, for tooling. `options.id` reuses a stable id so re-subscribing replaces the previous registration; `options.reads` (with `read(record)`) is the engine's extension contract — its path strings are not a stable user-facing API; the set is copied, so changing it afterwards has no effect. |
| `unsubscribe(id)`               | Removes the subscription and cancels a pending update.             |
| `update(mutate, ...args)` *(protected)*  | Mutates through `draft` and publishes — the recommended write form. Arguments after `mutate` are forwarded to it. |
| `draft: T` *(protected)*        | Write proxy that records changed paths.                            |
| `emitSoon()` *(protected)*      | Publishes on the next microtask, for writes made where notifying now is unsafe. |
| `preEmit(changed)` *(protected)* | Runs before notification — derive state here. `changed` is the set of paths the emit being closed recorded (empty: nothing was written through `draft`); an override that declares no parameter keeps working. |
| `emitUpdate()` *(protected)*    | Notifies subscribers whose read paths intersect the writes.        |
| `markAllChanged()` *(protected)* | Wakes every reader, after a write that bypassed `draft`.           |
| `didSetData()` *(protected)*    | Runs after `setData`/`restore` installed new data, before the replacement notifications — synchronize derived state here. |
| `dispose(): void` | Public, idempotently cancels owned work and calls `didDispose`; update, emitUpdate and watch then throw. |
| `signal: AbortSignal` *(protected getter)* | Lazily created; aborted on disposal. |
| `after(ms: number, task: () => void)` *(protected)* | Lazily schedules cancellable work; throws after disposal. |
| `didDispose(): void` *(protected)* | Called once after built-in cleanup; overrides must call `super.didDispose()`. |
| `data: T` *(protected getter)*  | The current data, read-only: reads are untracked, writes go through `update`/`draft`. |

Members are prototype methods — here and on `ComponentUpdateThrottle`, `CarburetorScope`,
`CarburetorHistory` and `Diagnostics`: override them with method syntax and reach the base through
`super`. Bind one with `@bind` before handing it out as a callback (`onClick={this.undo}`).

The protected members above are the whole subclass contract. The engine keeps its own state —
the version counter, the identity, the write set, subscribers, the scheduler — behind
module-private symbol keys, so a subclass may declare fields named `version`, `uid`, `writes`,
`scheduler`, `subscribers` and so on for its own purposes without disturbing delivery. The same
holds for `ResourceCache`, `ResourceCarburetor` and `AntiHookComponent` (a component may declare
`uid = this.props.userId`). `data` is the one reserved name: it is the protected getter above, so
do not redeclare it.

## `AntiHookComponent<P, S>`

| member                            | description                                                    |
|-----------------------------------|----------------------------------------------------------------|
| `useCarburetor(carburetor)`       | Tracked data for reading in render; establishes the subscription. |
| `connect(source)`                 | A persistent view, built once (a field initializer is the intended call site) and read directly in render — the view object is reused across renders, while each render opens a fresh record of the paths read: the source resolver runs at most once per render, shared by all reads of that render, and every access still dispatches through the proxy and records its path. `source` is a carburetor or a function resolving one, so a prop swap re-points it. |
| `connectSelection(source, select)` | A typed selection of connected data, safe to hand to a child gated by shallow props comparison. Call what it returns in render: the selector's reads subscribe the owner, the returned snapshot is detached plain data whose identity changes only when the selected content changes. |
| `useComputed(computed)`           | Reads a derived value and subscribes to it, not to its inputs.  |
| `useEffects()` *(protected)*      | Declares the component's effects; runs on mount and after every committed update. |
| `unUseEffects(prevProps)`         | Component-wide teardown, before every `useEffects` pass and on unmount. |
| `useEffect(name, cb, deps)`       | Runs `cb` when `deps` changed; its return value is that effect's cleanup. |
| `useEffect(effect, deps)`         | The same, keyed by the stable `effect` function itself (a module-level function or a `@bind` method) instead of a name. |
| `useStoreEffect(name, store, select, effect)` | Runs `effect(value, previous)` after mount and on each change of the store's selection, with no read in `render`; its return value is the run's cleanup. Also `useStoreEffect(name, computed, effect)`. |
| `shouldComponentUpdate(…)`        | The props/state gate. Override only with a `super` call.        |
| `@bind` *(decorator)*             | Binds a method once per instance, keeping it on the prototype and its reference stable. |

## Other exports

| export                                        | purpose                                     |
|-----------------------------------------------|---------------------------------------------|
| `computed(body, options?)`                    | Memoized derived value; `options.equals` judges the result by content instead of by reference. |
| `keyedComputed(body, options?)`               | One shared memoized value per string or number key: `todoLabel(id)`. |
| `transaction(body)`                           | One notification pass for a group of writes. |
| `UpdateThrottle` / `ComponentUpdateThrottle(ms)` | Coalescing for streaming sources; `UpdateThrottle` is the preferred name, the long one is kept. |
| `ResourceCarburetor(loader, options?)`        | Async state with status and cancellation; `options` carries `key`, `ttl`, `maxEntries`, `scheduler`. |
| `CarburetorScope`, `carburetorToken`, `CarburetorProvider`, `ScopedAntiHookComponent`, `Carburetor.dispose` | [Per-request stores and lifecycle](scopes.md#scopes-and-lifetimes). |
| `CarburetorChildScope` | A nested scope boundary that owns declared local token ids. |
| `connectDevTools`, `persist`, `CarburetorHistory`, `waitForUpdate` | Tooling.  |
| `diagnostics`, `Diagnostics`                  | [Development warning switch](../api-reference.md): independent instances and engine singleton. |
| `EResourceStatus`, `EDevToolsAction`, `EDevToolsMessageType` | Enums for the resource status and the DevTools protocol. |
| `getInitialResourceData` | [Initial resource state](../api-reference.md): Idle state only; adapters may seed their own state. |
| `CarburetorContext`                            | The context a scope is provided through. |
| `ResourceCache` `load`, `refresh`, `resolve`, `getFailure` | [Consumer API reference](../api-reference.md): resource loading, refreshing, resolution and failure access. |
| `CarburetorHistory` `undo`, `redo`, `canUndo`, `canRedo`, `clear`, `disconnect` | [Consumer API reference](../api-reference.md): history navigation and lifecycle. |
| `ResourceCarburetor` `load`, `refresh`, `clear`, `abort` | [Consumer API reference](../api-reference.md): resource loading, refreshing, clearing and cancellation. |
| `useCarburetorValue`, `useComputedValue`, `useResourceValue` (from `@react-carburetor/core/interop`) | [Consumer API reference](../api-reference.md): three opt-in interop readers. |
| `deepClone`, `shallowEqual`                   | Building blocks, exported for extensions.    |

The selected surface is about extensions, not user-facing adapter recipes: `Carburetor` takes initial data, `getInitialResourceData` returns only an Idle resource state, and a custom adapter can seed its own state. A plain `Carburetor` is not a resource loader. A new `Diagnostics` instance is independent; it does not replace the engine's `diagnostics` singleton. Toggling that singleton affects development complaints, but cannot restore warning strings stripped from production builds.

<!-- example:file examples/readme/Tooling/Adapter.ts -->
```ts
import {Carburetor, Diagnostics, diagnostics, getInitialResourceData} from '@react-carburetor/core';
interface User {name: string}
const adapterState = new Carburetor(getInitialResourceData<User>());
const localDiagnostics = new Diagnostics();
localDiagnostics.setEnabled(true);
localDiagnostics.report(`Adapter starts in ${adapterState.getData().status}`);
const wasEnabled = diagnostics.isEnabled();
try {
    diagnostics.setEnabled(false);
} finally {
    diagnostics.setEnabled(wasEnabled);
}
```

Internals — the tracking proxies, the proxy cache, path string plumbing, the update scheduler
and the batch coordinator — are deliberately not exported: they are implementation details, and
a test pins the exported surface so one does not slip in by accident.
