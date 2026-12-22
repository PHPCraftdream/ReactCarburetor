# Caveats

Limits worth knowing before they surprise you.

- Don't stash tracked data outside render. A read there records nothing — outside a render attempt
  it can never alter what any render established — so it buys no subscription coverage, and a
  proxy kept across renders may point at replaced data.
- Tracking covers plain objects and arrays. Ordinary unlocked `Map`/`Set` leaves expose cached
  native facades: intrinsic arguments from tracked read/draft views resolve to their original
  raw keys, members and roots, so `draft.map.set(draft.key, value)` updates the existing key.
  Method chaining and `forEach` callback collections retain that facade's receiver semantics.
  Exposed plain members, keys and own data links also subscribe to their ordinary writable
  aliases; writes through those plain paths wake readers without changing raw entry identity.
  A native backlink to the store root necessarily subscribes to the whole store.
  `Date`, custom instances and unsupported native subclasses remain raw. Native reads are coarse
  leaf reads; ordinary Date raw identity is preserved without read/write wrapping. A Date draft
  exposure lasts through the synchronous turn. Each publication checks its time value through the
  end of that turn and one microtask hop. Cleanup only forgets exposures: it does not flush, write,
  or publish. An `emitSoon` queued in the same turn runs before cleanup. A mutation after the last
  publication is discarded when the exposure is cleared, not merged into a later update. Distinct
  paths are retained conservatively after movement, which can cause extra wakes. Descriptor checks
  verify only that the source key still points to the Date; the owner must keep the container
  attached. A detached container that still points to the Date may cause a conservative false wake.
  Net changes produce opaque history snapshots; unchanged setters and mutations reverted before a
  publication produce no Date write. Date subclasses, Dates with own properties, custom instances
  and unsupported native subclasses use conservative immediate exposure. Read tracking remains
  coarse at the raw leaf level.
  Alias answers for such a value are cached and refreshed only by a topological write, so an
  in-place mutation of the value — or of a `Map` behind the facade — keeps its stale alias set
  until then; that is the same invisibility an opaque leaf's contents already have. A topological
  write refreshes the ownership index for the changed subtree, not the whole store.
  A publication after bypassing `draft` invalidates the whole store. Replace values or use plain
  data for finer precision; an untrackable root has no narrower path to invalidate.
- **What counts as state.** A container's state is its own enumerable string-keyed data — what
  `Object.keys` lists — and an array's is its elements and `length`. Symbol keys, getters and
  setters, non-enumerable properties and non-index keys on an array are not state: they have no
  path, so diffing, `snapshot()` and `restore()` could not carry them. Development throws on them
  at the constructor, `setData`, `restore` and every `draft` write; a symbol key or a
  non-data `defineProperty` through `draft` throws in every build, including new properties with
  omitted writable/configurable flags, which JavaScript defaults to false; production does not check the
  rest and leaves their behaviour unspecified. Keep a derived value in a `computed`, and a value
  with its own identity in a `Map` or a class instance, which are leaves. Plain state must stay a
  tree: one object under exactly one path. The same plain object reachable from two paths
  (`{left: shared, right: shared}`) is not supported — a `draft` write records only the written
  path, so a reader of the other path is never woken (development reports this as an alias
  diagnostic), and a plain cycle is rejected outright. Keep one object per path: clone it, give
  each path its own object, or refer to a shared value by id. This limits plain state only —
  native values expose their own coarser alias rules (see the tracking caveat above), and
  selection results may alias and cycle freely; that freedom belongs to selections, not to the
  store.
- `update(mutate)` publishes when `mutate` returns. An `async` callback is accepted by its
  `void`-returning signature and publishes at the first `await`, leaving everything written
  afterwards unpublished — development warns about it. Do the async work first, then write.
- Render stays pure — nothing subscribes during render — but a write that lands between
  render and commit is only detected afterwards and corrected with an extra render. The check
  compares the store's recent writes with the paths the render read, so a write elsewhere in the
  store costs nothing; once the store has indexed more than 8192 distinct written paths since the render, or a write the store
  cannot name (`markAllChanged`, a write that bypassed `draft`) landed there, it falls back to
  re-rendering. There is no consistency guarantee *within* a single
  concurrent render pass; don't write to stores from render.
- The props gate means a component that relied on its parent re-rendering to pick up data it
  never read will stop updating. Read what you render, through `useCarburetor`.
  A parent that mutates an object in place and passes the same reference down is the common case:
  the child's props stay shallow-equal, so even the parent's `forceUpdate` does not reach it. Keep
  data that changes in a store the child reads, or replace the gate for that one component with
  `shouldComponentUpdate(): boolean { return true; }` (a deliberate override, see
  [docs/hazards.md](../hazards.md)).
- Ordinary plain-tree undo/redo records patches — O(changed values), not O(state). Steps that
  replace, mutate or read a native value through `draft` use owned detached graphs instead.
  `CarburetorHistory` works with the `Carburetor` family — `Carburetor`, `ResourceCarburetor`,
  `ResourceCache` and their subclasses. `attachPatchListener`, `IPatchSource` and
  `IPatchObserver` are the engine's internal protocol: they change between versions, are not part
  of the stable public contract, and custom history sources are not supported.
- Overriding a lifecycle method without calling `super` silently disables effects, subscription
  cleanup or the props gate. Override `useEffects` / `unUseEffects` instead. A `componentDidMount`
  override that skips `super.componentDidMount()` is reported in development — on the next entry
  into the base lifecycle, the first `componentDidUpdate` or unmount. Detection covers prototype
  overrides; a `componentDidMount` assigned in a subclass constructor is not reported — declare
  overrides as methods.
