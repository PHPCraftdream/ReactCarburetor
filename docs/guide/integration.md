# Beyond class components

Hooks interop, and the engine without React.

## Hooks interop

The recommended lint preset reports hooks in components, these included: a component that needs one is an
`AntiHookComponent`. Code that reads stores through this entry allows it by mask in the options of
[`no-react-hooks-in-components`](../rules.md#allowing-the-interop-hooks), for the whole project or for some
folders:

```json
{
  "rules": {
    "carburetor/no-react-hooks-in-components": ["error", {"allow": ["@react-carburetor/core/interop"]}]
  }
}
```

The engine needs no hooks, but the ecosystem around it is hooks-first. An opt-in entry point
bridges the boundary, with the same path precision: the selector is run through the tracking
proxy to learn what it depends on.

For reactive selectors, read a primitive with `data.key` or `Reflect.get(data, 'key')`.
`Object.getOwnPropertyDescriptor(data, 'key')?.value` and
`Object.prototype.hasOwnProperty.call(data, 'key')` inspect structure, but do not register a
dependency on that primitive value. Descriptor lookup is also part of `Object.keys` and
`for…in`; those operations track the key set without subscribing to every listed value.
Descriptor values that are plain objects or arrays remain read-only wrapped views, so later
ordinary property reads through them are tracked. A frozen or otherwise locked property whose
object value cannot legally be wrapped is refused in development; production may return the raw
value at that boundary. Keep store data unfrozen if those read guarantees matter.

<!-- example:file examples/readme/Interop/NameBadge.tsx#nameBadge -->
```tsx
import {useCarburetorValue, useComputedValue} from '@react-carburetor/core/interop';

const selectProfileName = (data: {name: string}) => data.name;

const NameBadge = () => {
    const name = useCarburetorValue(profileCarburetor, selectProfileName);
    const unread = useComputedValue(unreadCount);

    return <span>{name} ({unread})</span>;
};
```

Built on `useSyncExternalStore`, so it is tearing-safe and SSR-safe. Selected plain objects,
arrays, `Map`, `Set` and `Date` values are detached for a stable React snapshot; a class instance
cannot be copied safely, so selecting one directly or inside another value throws an actionable
error — select the fields you render instead. The optional third argument is the equality check
that decides whether a recomputed selection counts as changed. It defaults to a structural
comparison — own enumerable string keys and `Object.is` values, recursively through plain objects
and arrays, a detached Date by its timestamp, and detached Map/Set size, iteration order and
entries — because detached containers would never compare equal by reference: a selector rebuilt
on every render, or a write that replaces an ancestor without changing its content, would
otherwise re-render every time. Pass `Object.is` explicitly for the old, reference-only behavior.
With the default comparison a changed selection keeps the previous references of its unchanged
nested objects and arrays, so rows of a selected list can be `React.memo` children.

A resource cache has a hooks reader too:
`useResourceValue<T, TArgs, R>(source, args, select, isEqual?)` returns `TReadonly<R>`.
The selector is **required**; there is no two-argument overload or implicit whole-resource selection.
A stale entry is loaded **after** committed publication and subscription attachment, never during
render (development reports a load started in render). Server rendering selects without loading,
subscribing or acquiring write proofs.

Using the `User` and `users` declarations from the cached-resource example above:

<!-- example:file examples/readme/Interop/HookUserBadge.tsx#hookUserBadge -->
```tsx
import type {IResourceView, TReadonly} from '@react-carburetor/core';
import {useResourceValue} from '@react-carburetor/core/interop';

const selectUserBadge = (view: TReadonly<IResourceView<User>>) =>
    view.data === undefined ? undefined : {name: view.data.name};

const HookUserBadge = ({id}: {id: string}) => {
    const user = useResourceValue(users, [id], selectUserBadge);

    return <span>{user?.name ?? '…'}</span>;
};
```

The selector must be pure and synchronous; returning an input branch is supported — the engine
detaches it before returning the result — but do not retain the input or close deferred callbacks
over it. **Child and effect reads of returned selections do not collect dependencies**: explicitly
project everything the child consumes. `view => view.data` observes the whole data graph; a narrow
projection ignores excluded leaves. Hoisted or correctly memoized selectors reuse completed results
on unchanged parent renders; a fresh inline selector remains correct but executes again.

Selector functions should be capture-free where possible. The linter warns about selectors that
capture render bindings (H34) and `useMemo`/`useCallback` over values already read by these hooks
(H33); prefer selecting the whole record and picking during render, or deriving in the selector or
a `Computed`. For capturing handlers, use a child `AntiHookComponent` with props and an `@bind`
method, or convert the component. The class `useResource` view is readonly (writes throw for the
built-in resource sources; a custom `IResourceSource` without a `fieldView` hands out its plain
view — readonly by type and contract, without runtime protection) and
subscribes to the fields it reads; presentation overrides belong to the caller via
`{...view, name: 'local'}`. `connectSelection` remains the tool for detached memo-child
projections.

## Without React

`@react-carburetor/core/engine` is everything except the React layer, so the same stores can drive a
terminal UI, a canvas, a native view or a server process. Two pieces of the engine are all a renderer
needs. A `computed` whose body builds the output is re-run only when a path it read is written, over
any number of stores, and `frame.watch(onChange)` calls back only when the output actually changed,
with the new and the previous value:

<!-- example:file examples/readme/Tooling/WithoutReact.ts#frame -->
```ts
// The frame is derived state: its body runs again only when a field it read was written.
const frame = computed<string>((read) => {
    const {done, total} = read(progress);

    return `[${'#'.repeat(done)}${'.'.repeat(total - done)}] ${done}/${total}`;
});

/** Paints a frame; any renderer goes here: a terminal, a canvas, a native view. */
const paint = (next: string): void => {
    console.log(next);
};

// Called with the new frame (and the one before it) only when the output changed.
const stopPainting = frame.watch(paint);

progress.advance(3);        // repaints: the frame read `done`
progress.rename('deploy');  // does not: the frame never read `label`

stopPainting();
```

A store's `watch(select, onChange)` does the same for one store and one selection, and hands the
callback detached values:

<!-- example:file examples/readme/Tooling/WithoutReact.ts#watch -->
```ts
/** Receives detached values, the new one and the one before it. */
const logDone = (next: number, previous: number): void => {
    console.log(`done: ${previous} -> ${next}`);
};

const selectDone = (data: IProgress): number => data.done;

// One store, one selection; the returned function stops watching.
const stopWatching = progress.watch(selectDone, logDone);

stopWatching();
```

`storeEffect(store, select, effect)`, or `storeEffect(computed, effect)`, is `useStoreEffect` without a
component: the effect runs at once for the current value, then after each change, and what a run
returns is cleaned up before the next run and when the returned disposer is called:

<!-- example:file examples/readme/Tooling/WithoutReact.ts#effect -->
```ts
/** Shows a spinner for the label while it is current; the cleanup hides it again. */
const showLabel = (label: string): TEffectCleanup => {
    console.log(`start: ${label}`);

    return (): void => console.log(`stop: ${label}`);
};

const selectLabel = (data: IProgress): string => data.label;

// Runs now for 'deploy', then for each new label after the previous run's cleanup.
const stopLabel = storeEffect(progress, selectLabel, showLabel);

progress.rename('release'); // stop: deploy, start: release

stopLabel();                // stop: release
```

An adapter for another UI library is the same calls behind that library's own subscription
primitive. The class components, `connect()` and the hooks stay React-only: they are built on React's
commit phase, not on a renderer-neutral one.
