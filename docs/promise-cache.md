# Promise cache: design notes

The engine already has `ResourceCarburetor` — one async value with a status, deduplication and
abort. It holds a *single* slot: loading with different arguments aborts the previous request and
overwrites the same state. That is the right shape for "the current user's profile" and the wrong
shape for an API layer, where the same loader is called with many arguments and the answers are
worth keeping.

`ResourceCache` is that second shape: many entries keyed by arguments, each with its own status and
freshness. The goal is that a consumer does not reach for TanStack Query — not that this becomes
TanStack Query.

## Non-goals

Stated up front, because each one is a whole subsystem and pretending otherwise is how a cache
becomes a framework:

- **retries with backoff** — a failed request stays failed until something asks again;
- **refetch on window focus, reconnect or interval** — no global listeners are installed;
- **pagination and infinite lists** — no cursor or page-merging logic;
- **normalisation** — entries are whatever the loader returned, not a graph of entities;
- **optimistic updates** — there is no rollback; `setAnswer` installs an answer that is already known.

## The shape of the data

One carburetor holding a flat dictionary:

<!-- example:file examples/api/resources/promise-cache/CacheShape.ts#doc -->
```ts
interface IResourceCacheData<T> {
    entries: IDict<IResourceEntry<T>>;
}
```

When an entry was last used is **not** in there. It is bookkeeping rather than state, and putting it
in the entry would make `getEntry` write to the store on every read — breaking the rule this design
states two sections down, and putting a meaningless field into dehydrated output.

Flat and keyed by string, because that is what makes path precision work for free: a component
reading `entries.<key>.data` subscribes to exactly that entry, and writing another entry's data
wakes nobody else. Nesting by argument shape, or keeping entries in a `Map`, would both throw that
away — a `Map` is untrackable (see [hazards.md](hazards.md), H19) and would make every write
invalidate the whole cache.

## The key is escaped, and this is not cosmetic

Paths in this engine are dot-separated, and matching treats a prefix as an ancestor. A key built by
`JSON.stringify` can contain dots, and then two unrelated entries become relatives. Measured on the
built engine before any of this was written:

```
entries.a   read by one subscriber
entries.a.b written by another entry
pathsIntersect(...) === true      // writing entry "a.b" wakes the reader of entry "a"
```

So the key is escaped, JSON-Pointer style: `~` becomes `~0`, `.` becomes `~1`. The same probe with
escaped keys returns `false`. The escape is reversible, which keeps the key readable in devtools —
`{"id":"a~1b"}` is still recognisably the argument that produced it — and it is the only
transformation applied, because the dot is the only character path matching gives meaning to.

`WILDCARD_PATH` is `"*"`, and a key can never equal it: the key is always JSON, so it always carries
a quote, a digit or a brace. A test pins that, because if it ever stopped being true, one entry would
silently subscribe to the entire cache.

## Freshness is lazy; passive reads do not write

The default TTL is 30 seconds, and `Infinity` means an entry never goes stale. A default of zero —
which is what the hooks libraries use — would make every read refetch and leave the cache as nothing
but a deduplication layer, which is a surprising thing for something called a cache.

An entry records `updatedAt`. Whether it is stale is computed when someone asks —
`now - updatedAt > ttl`, where `now` is `Date.now()` (the store's time, which is the clock's time for a
store with a `createTestClock()` attached) — and never by a timer. The cache treats an answer as stale
strictly past `ttl`, while the slot answer memory treats `>= ttl` as stale — a documented
difference. Timers would mean a handle per entry to leak,
wake-ups in an idle tab, and a cache that keeps the process alive.

`getEntry` only reports staleness. `useResource` starts the refetch after commit, never during render: synchronous publication from render would notify subscribers mid-render (see [hazards.md](hazards.md), H11).
`suspend` must arrange a request while rendering to supply its pending promise, so that path defers
publication to a microtask. A stale Success keeps its old value while revalidating; a Suspense-only
reader needs another parent render to display the answer unless it also subscribes.

## A failed refresh keeps the good data

`ResourceCarburetor.settleError` moves the state to `Error`, which makes the previous value
unreachable. For a cache that is wrong: the interface should show the last known data *and* that
refreshing failed. So an entry keeps `data` across a failed refresh and carries the error separately,
and only an entry that never succeeded lands in `Error` with nothing to show.

For the same reason, refreshing an already-successful entry does not move it back to `Pending`:
there is nothing to put in place of the data, and flashing a spinner over data the user is reading is
a regression, not a loading state. The refresh is visible as a separate flag.

Explicit invalidation belongs to request ordering: an answer from a request started before
`invalidate`/`invalidateAll` may land, but cannot erase the newer stale mark or disarm its retry.
A subsequent request can consume that invalidation. Failed entries otherwise stay quiet until an
explicit re-arm; aborting a retry does not cause an automatic failure loop.

## The public surface

| Member | Purpose |
|--------|---------|
| `getEntry(...args)` | The entry as it is now, with a `stale` verdict. Does not start anything, and does not write — `Carburetor.read` is the tracked-read API, so this one is named after `getData`. |
| `load(...args)` | Resolves from the cache when fresh, otherwise fetches. Concurrent identical calls share one request. |
| `refresh(...args)` | Always fetches, ignoring freshness. Replaces the entry on success, keeps it on failure. An in-flight request for the key is restarted; the earlier handle promise settles with the new request's outcome. |
| `setAnswer(args, data)` | Installs an answer the caller already has, such as what a save returned: a fresh Success whose age starts now, with any earlier failure or invalidation over. `args` is an array, as in `useResourceValue`. A request in flight for the key is older than this answer, so it is cancelled, its late result is ignored and its awaiters resolve. |
| `updateAnswer(args, previous => next)` | The same as `setAnswer`, with the answer built from the current one (`undefined` when there is none), such as a list with one row replaced. Returning `undefined` leaves the entry and its request alone. |
| `clear()` | Cancels every in-flight request and removes every entry in one publication (replaces `forgetAll`), including a request whose entry a public replacement removed. |
| `invalidate(args)` | Marks one entry stale without touching its data. Never refetches: entries being read refetch on their next read, and `refresh` fetches one now. Also clears `failed`, re-arming an entry whose last attempt failed. |
| `invalidateAll()` | Marks every entry stale and re-arms any failed entry, the usual move after a write the server accepted. Never refetches. |
| `invalidateWhere((key, entry) => boolean)` | Marks the matching entries stale in one publication, such as every page of one list. `key` is the value the entry is stored under: what the `key` option returned, or by default the only argument, the array of arguments, or `null` for none. The arguments themselves are not kept. Every entry is asked about before any changes; one the condition itself removes or replaces after picking it is left alone. |
| `forget(args)` | Removes one entry, cancelling its request first so a late answer cannot resurrect it. |
| `forgetAll()` | Removed; use `clear()`. |
| `suspend(args)` | Reads for Suspense: a miss or re-armed Error throws its request; a non-invalidated Error throws its failure. Stale Success revalidates with deferred publication and returns the old value. |
| `abort(args)` | Cancels one entry's in-flight request, leaving whatever data the entry already holds. |
| `abortAll()` | Cancels every request in flight. |

Each fresh `load(...args)` hit resolves through its own fulfilled `Promise<void>` allocation,
including hits for different keys and repeated hits on the same key. It holds no arguments, entry,
payload or raw failure, and is not shared across caches. Each caller's `await` or `.then` reaction
still runs asynchronously; each `.then` creates an independent child promise, so a throwing callback
rejects only that child. Pending joins, forced refreshes and actual loader failures retain their
request-owned promises. The `load` and `refresh` promises resolve when the loader fails (a failure is state, not a rejection); such a promise rejects with an `AbortError` only when the request is superseded before its loader started.

A request cancelled or superseded synchronously before its loader can run, during its Pending publication or
by an `abort` listener of the request it replaces, rejects with `AbortError`. A replacement request keeps its own
ownership, and what a listener wrote stands: the cache reads its state again after the listeners have run.

The one-entry and all-entries variants are separate methods rather than one optional argument:
arguments can be `void` — `load()` takes none then — so an argument-less `abort()` would be
genuinely ambiguous between "this one entry" and "all of them".

## Keys and switching entries

By default the key is derived from the arguments: none → the single `void`-style key, one argument
→ today's rule on it, two or more → their JSON form (trailing `undefined` stripped). The `key`
option — `(...args) => string | number` at construction — replaces that derivation, which is how
two different call shapes are made to share one entry. A returned value that is not a finite
number or string is a `TypeError` at the call.

Loader arguments must be fixed-length and required (no optional, default-value or variable rest
members): the runtime appends the abort signal right after the loader arguments, so a bare `load()`
would deliver the signal inside an optional argument. When the argument tuple is inferred,
TypeScript rejects default-value parameters; optional and rest members are a rule rather than a
compile error, and with explicit generics even an optional member is accepted — the runtime still
appends the abort signal after the arguments, so prefer the explicit `id: string | undefined` form.
Call `load(undefined)` in that case; trailing `undefined` arguments still do not split keys.

"Click shows another record" needs no selection state: the handler calls `load(id)` and the
component reads `this.useResource(cache, id)` (or `this.useCarburetor(slot)` on a
`ResourceCarburetor`). A fresh stored answer for the key skips the request; a new key loads that
entry. On a `ResourceCarburetor`, `ttl`/`maxEntries` additionally let earlier answers per key be
remembered and reused while fresh.

Eviction is not optional: without it the cache grows by one entry per distinct argument set for the
lifetime of the process. A maximum entry count is set in the constructor — `100` entries by
default, like the slot's answer memory — least-recently-used entries
go first, and an entry is never evicted while a request for it is in flight or while a component is
subscribed to it.

Raw loader rejections are not part of the serialized entry. Replacing an entry with `setData()`,
`restore()` or `fromJSON()` cannot leave its former rejection attached to a different Error.
Subclass actions using `draft`/`update` also reconcile changed error/status paths before subscribers
run; unchanged entries retain their raw failures. Raw-failure reconciliation does not cancel requests.

## Hooks: required synchronous selection

<!-- example:file examples/api/resources/promise-cache/Hooks.tsx#doc -->
```tsx
import {IResourceView, TReadonly} from '@react-carburetor/core';
import {useResourceValue} from '@react-carburetor/core/interop';

const selectName = (view: TReadonly<IResourceView<User>>) => view.data?.name;
function UserName({id}: {id: string}) {
    const name = useResourceValue(users, [id], selectName);
    return <span>{name ?? 'loading'}</span>;
}
```

`useResourceValue<T, TArgs, R>(source, args, select, isEqual?)` returns `TReadonly<R>`; the loader
arguments are an explicit tuple (`[]` for a resource without arguments) and precede the selector.
The selector is required; there is no two-argument hook or implicit whole-resource selection.
It is pure and synchronous, borrowing an evaluation-scoped read input. Do not retain that input
or close deferred callbacks over it. Returning an input branch is supported: capture detaches it
before the component receives it. Only selector/capture reads and engine loading dependencies
subscribe; child/effect reads of a returned selection do not discover additional dependencies.
`view => view.data` explicitly captures the whole graph; use a narrow projection to ignore leaves.

Hoisted or memoized selectors reuse both the result and closed dependencies on unchanged parent
renders. Inline selectors remain correct but execute again. Structural equality retains equal
results and unchanged detached subtrees. Plain/null-prototype objects, arrays with holes, cycles,
aliases and ordinary Date/Map/Set retain the existing selection policy; unsupported class/native
subclasses are rejected. Object-keyed collections compare conservatively. A custom comparator
receives detached readonly values; true promises observational equivalence and retains the old
result, but never prevents dependency migration. Changing its identity reconsiders the value.
Readonly is the library's compile-time immutable-by-contract policy, not deep freezing.

Presentation overrides are caller-owned, for example `{...selected, name: 'local'}`. Assigning,
defining or deleting hook-result fields is unsupported. The class `useResource` view is readonly
(writes throw for the built-in cache/slot sources; a custom `IResourceSource` without a `fieldView`
returns its plain view — readonly by type, no runtime guard) and subscribes to the fields it reads —
reading `data` subscribes to the whole data
field; `connectSelection`
remains the tool for detached memo-child values. Caching of the class `useResource` facade is a
known limitation: it is not done, so the facade object is rebuilt rather than reused across reads.

Hook loading starts only after committed publication and subscription attachment, using current
committed arguments and fresh eligibility. Selected-value equality does not suppress loading
lifecycle notifications. Pending loads deduplicate; failures disarm automatic retry until explicit
invalidation. Settlement rearming is scoped to the active reader generation. Parent renders resolve
TTL freshness even without a source write; no TTL timer is installed. Server selection performs no
load, subscription or proof acquisition; hydrated readers load only after client commit.

## Server rendering

The cache is a carburetor, so `CarburetorScope.dehydrate()` already serialises it and
`CarburetorScope.hydrate()` already restores it; the standalone cache also exposes its own
`toJSON()`/`fromJSON()` and `snapshot()`/`restore()`. Cache entries are plain data, so their serialised form is
detached as long as the loaded values themselves are plain trees; a `Map`, `Set`, `Date` or class
instance inside a loaded value is carried by reference, as with any snapshot. The cache
preserves `updatedAt` exactly as serialized; the client's first read
judges freshness using its own clock. Clock skew can affect that verdict, so hydration does not
guarantee freshness. An old timestamp or invalidated entry remains stale, and the normal TTL check
is `now - updatedAt > ttl` (`Date.now()`, or a test clock's time). A stale entry read by a mounted hook may refetch after commit;
hydration itself does not refetch every entry.

## Persistence of a store (`persist`)

`persist` is a store tool, not a cache one, but it shares the same wire-form discipline: a
store is mirrored to any `IStorageLike` (`getItem`/`setItem`/`removeItem`) on every change,
and the returned disposer stops the mirroring and flushes a state still held back. Two
options bound its cost. `throttleMs` limits write frequency: the first write is immediate,
later flushes wait out the window, and the final write is guaranteed — the disposer, or the
store's own disposal, writes a state a throttled flush has not written yet. `partitions` lists top-level branch names stored
under their own keys (`key + "." + branch`), so a flush stringifies and rewrites only the
dirty branches; a legacy whole-store key is still read when no partition entries exist, and
the first write seals the per-branch baseline once. The legacy key is never removed (an older
version of the app can still read it), so clearing every partition entry restores the old
state from it; remove the legacy key yourself to reset for good. A failed partition write or removal stays
failed but retryable — the next notification and the disposer both retry it. A failed restore
is reported in development (the stored data is removed for a single partition, and kept when
several partitions are configured, since the guilty one is unknown).
