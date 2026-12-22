# Tooling

DevTools, persistence, undo/redo and watching a store outside React.

<!-- example:file examples/readme/Tooling/DevTools.ts#tooling -->
```ts
// Redux DevTools: state inspection plus time travel back onto the carburetors.
const stopDevTools = connectDevTools({todos: todoCarburetor, filter: filterCarburetor});

// Mirror a store in a storage; loads what was stored on connect. Writes are coalesced into one
// stringify per microtask; `coalesce: false` writes on every notification instead, so with the
// default immediate delivery each write lands before the writing call returns (a throttle or a
// transaction delays the notification, and the write with it).
const stopPersist = persist(settingsCarburetor, {key: 'settings', storage: localStorage});

// React to a selection outside React; onChange runs only when it changes.
const stop = todoCarburetor.watch((data) => data.activeCount, (next, previous) => log(next, previous));

// Undo/redo built on patches.
const history = new CarburetorHistory(todoCarburetor, {limit: 50});
history.undo();
history.redo();

// Await the next update — for throttled stores and async resources in tests.
await waitForUpdate(presenceCarburetor);

// Stop subscriptions and tooling when their owner is done.
stop();
stopPersist();
stopDevTools();
history.disconnect();
```

Call the returned disposers and `history.disconnect()` when the owner is done; see the [consumer API reference](../api-reference.md).

With `throttleMs`, call the disposer's `flush()` on `pagehide` and on `visibilitychange` to hidden, so a
tab closed inside the window keeps its last change; see
[Writing before the page goes away](../examples/tooling.md#writing-before-the-page-goes-away).

`persist` writes the store's wire form (`toJSON()`) and restores parsed JSON through `restore()`;
a subclass with a different wire form overrides `toJSON()` to produce JSON its `restore()`
accepts. `ResourceCarburetor` includes its settled argument key in the wire form, so a restored
successful or failed answer is reused only for matching arguments; Pending restores as Idle.
`ResourceCache` exposes its own `toJSON()`/`fromJSON()` (wire form) and `snapshot()`/`restore()`
(detached copy) for the same purpose. See
[docs/promise-cache.md](../promise-cache.md)
for the resource and cache serialization details.

Failed storage reads reach `persist`'s `onError` handler without deleting unread data; without a
handler, a read failure throws. `previousKeys` optionally lists old whole-storage keys in priority
order: when the current key is absent, the first present old key is restored, written immediately
under the current key in normalized form, then removed. Failed restores leave old data untouched.
Current data takes precedence. Partitioned persistence checks old whole keys only when the current
key and its partition entries are absent.

`version` wraps writes as `{__carburetorVersion, data}` and treats raw legacy JSON as version 0. `migrate[n]`
converts n-1 to n; the complete chain is validated synchronously. `prune: true` removes unknown
keys from populated plain-object schemas while preserving defaults; empty objects remain open
dictionaries. For populated dynamic dictionaries use the `prune` callback instead of `prune: true`.
Future versions and migration failures preserve stored bytes and block later writes until reconnect.
Schema options cannot be combined with `partitions`; versionless persistence keeps its existing
wire format.

<!-- example:file examples/readme/Tooling/Persist.ts -->
```ts
import {Carburetor, IStorageLike, persist} from '@react-carburetor/core';

interface IProfile {
    name: string;
    skills: Record<string, number>;
}

const storage: IStorageLike = {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: key => localStorage.removeItem(key),
};

// v1 renamed `nick` to `name`; v2 added `skills`, which the current defaults fill in.
const renameNick = (state: unknown): unknown => {
    const {nick, ...rest} = state as {nick?: string};
    return {...rest, name: nick ?? ''};
};
const keepAsIs = (state: unknown): unknown => state;

const profile = new Carburetor<IProfile>({name: '', skills: {letters: 0, numbers: 0}});
const stop = persist(profile, {
    key: 'app.profile',
    storage,
    version: 2,
    migrate: {1: renameNick, 2: keepAsIs},
    // Drops keys the current shape no longer has, such as a retired `logic` field.
    prune: true,
});

stop();
```

`CarburetorHistory` records undo/redo steps for plain-tree stores as patches — O(changed values),
not O(state) — while steps that replace, mutate or read a native value through `draft` use
complete detached graphs instead of patches, so undo/redo stays faithful for native `Map`/`Set`/`Date`
values too. History works with the `Carburetor` family — `Carburetor`, `ResourceCarburetor`,
`ResourceCache` and their subclasses. `history.clear()` captures the current baseline and discards
pre-clear deferred writes; other histories stay independent. See the
[consumer API reference](../api-reference.md)
for the options and the replay semantics.
