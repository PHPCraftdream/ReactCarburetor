# Hazard catalogue

This document is the specification for the lint rules shipped in `@react-carburetor/core/lint`.
Every hazard below is a way to use React Carburetor that compiles, runs, and produces wrong
behaviour **without any error** — a component that never updates, a write nobody hears, an
effect that never cleans up. That silence is the reason the rules exist: the type system
catches the loud mistakes already.

Each entry records the same fields, so a rule can be written from it without re-deriving the
semantics:

- **Wrong** — the smallest code shape that triggers it.
- **Why it is silent** — what the engine does instead of failing.
- **Right** — the supported form the rule points at.
- **Rule** / **Severity** — the rule name and its default level in the recommended config.
- **Detection** — what the rule matches on, and what it cannot see.
- **False positives** — the honest risk, and the escape hatch where one is needed.

## What the rules can and cannot see

Ordinary `Date` leaves are opaque to tracking: reads subscribe to the raw Date leaf, and raw
identity is preserved without wrapping reads or writes. Draft exposures last through the end of
the synchronous turn and one microtask hop; each publication checks the Date's time value in that
window. Cleanup only forgets exposures: it does not flush, write, or publish. An `emitSoon` queued
in the same turn runs before cleanup. A mutation after the last publication is discarded when the
exposure is cleared, not merged into a later update. Distinct paths are retained conservatively
after movement, which can cause extra wakes. Descriptor checks verify only that the source key
still points to the Date; the owner must keep the container attached. A detached container that
still points to the Date may cause a conservative false wake. A net change produces an opaque
history snapshot; unchanged setters or mutations reverted before a publication produce no Date
write. Normal updates publish synchronously; `emitSoon` is deferred, and multiple synchronous
publications can schedule multiple wakes. Date subclasses and Dates with own properties use
conservative immediate exposure.

oxlint's JS plugin API is ESLint's, and neither gives a JS rule the TypeScript type checker.
Every rule here is therefore **syntactic**: it recognises carburetor code by shape, not by
type.

The shapes a rule may rely on:

- a class whose `extends` clause names `AntiHookComponent` or `ScopedAntiHookComponent`;
- a class whose `extends` clause names `Carburetor` or `ResourceCarburetor`;
- `this.draft`, `this.data`, `this.update(...)`, `this.emitUpdate()`, `this.emitSoon()`
  inside such a class;
- `this.useCarburetor(...)`, `this.useComputed(...)`, `this.useEffect(...)` inside a component;
- a call to the imported `computed(...)` or `transaction(...)`;
- `.getData()`, `.get()`, `.subscribe(...)`, `.watch(...)` as member calls.

A rule that would need a type to be correct (is this `.set()` a `Map` or a setter of my own?)
is documented as such, defaults to `warn` at most, and states its heuristic. Detection uses
fixed names from `native/src/rules/support/bases.rs` and direct syntax; it does not resolve
arbitrary inheritance chains. Custom component classes should directly inherit
`AntiHookComponent` or `ScopedAntiHookComponent` to be recognised. Configuration uses severity
(`error`, `warn`, `off`); `require-module-function` also accepts `scope: "all"` (default) or
`"classes"`. Suppress a diagnostic with the host's disable comment or set that rule to `off`.

## Rule index

| # | Rule | Group | Severity | Type info needed |
|---|------|-------|----------|------------------|
| H1 | `no-get-data-in-render` | reads | error | no |
| H2 | `no-computed-get-in-render` | reads | error | no |
| H3 | `no-computed-get-in-computed` | reads | error | no |
| H4 | `no-use-carburetor-outside-render` | reads | error | no |
| H5 | `no-escaping-tracked-data` | reads | warn | no |
| H38 | `no-computed-in-render` | reads | error | no |
| H39 | `no-props-in-computed` | reads | error | no |
| H28 | none — a development diagnostic, not a rule | reads | — | — |
| H6 | `require-emit-after-draft-write` | writes | error | no |
| H7 | `no-direct-data-write` | writes | warn | no |
| H8 | `no-external-data-mutation` | writes | error | no |
| H9 | `no-tracked-data-mutation` | writes | error | no |
| H10 | `no-untrackable-draft-mutation` | writes | warn | helps |
| H11 | `no-store-write-in-render` | writes | error | no |
| H12 | `require-super-in-lifecycle` | lifecycle | error | no |
| H13 | `no-lifecycle-class-property` | lifecycle | error | no |
| H21 | `no-handler-created-in-render` | lifecycle | warn | no |
| H22 | `require-bind-for-passed-method` | lifecycle | error | no |
| H14 | `no-async-effect` | effects | error | no |
| H15 | `no-duplicate-effect-name` | effects | error | no |
| H16 | `require-effect-deps` | effects | warn | no |
| H17 | `no-async-transaction` | boundaries | error | no |
| H18 | `no-module-level-store` | boundaries | off | no |
| H19 | `no-untrackable-store-data` | boundaries | warn | helps |
| H20 | `require-subscription-disposal` | boundaries | warn | no |
| H23 | `no-external-data-mutation` (shared with H8) | cache | error | no |
| H24 | `no-unserializable-cache-args` | cache | warn | no |
| H25 | `require-invalidate-after-mutation` | cache | off | no |
| H26 | `no-store-write-in-render` (shared with H11) | cache | error | no |
| H27 | none — a judgement about the data | cache | — | — |
| H29 | `require-method-for-closure` | allocations | warn | no |
| H30 | `require-module-function` | allocations | warn | no |
| H31 | `no-function-in-render` | allocations | warn | no |
| H32 | `no-closure-in-update` | allocations | warn | no |
| H40 | `prefer-function-component` | allocations | warn | no |
| H33 | `no-memo-over-store-read` | allocations | warn | no |
| H34 | `no-capturing-hook-selector` | allocations | warn | no |
| H35 | `max-render-depth` | lifecycle | warn | no |
| H36 | `one-export-per-file` | boundaries | off | no |
| H37 | `prefer-readonly-array-param` | style | off | no |

Three of these overlap with a runtime diagnostic the engine already reports in development
(H6, H14, H17). The rule is still worth having: it fires on code paths that were never
executed, and in CI rather than in a console nobody is watching.

All four syntactic forms of a change count wherever a rule looks for one: `x.y = v`, `x.y++`,
`delete x.y`, and an in-place array method (`push`, `splice`, `sort`, …). A rule that handled only
assignment would miss three quarters of the hazard.

**34 catalogue rules are implemented**, covering H1–H23, H26 and H29–H40: reads (H1–H5, H38, H39), writes
(H6–H11), lifecycle (H12, H13, H21, H22, H35), effects (H14–H16), boundaries (H17–H20, H36) and
allocations (H29–H34, H40), with H23 and H26 folded into shared rules. H24 and H25 are not implemented;
H27 is not a rule. The plugin registry totals 60 rules: the 34 catalogue rules, `require-hoisted-constant`,
`max-render-lines`, three `useStoreEffect` rules (`no-store-read-in-effect-deps`, `no-inline-store-effect`,
`prefer-store-effect`), the `no-unrecognized-base` setup check,
`no-react-hooks-in-components`, six house-style rules, two folder-size rules and eleven opt-in
[functional-class rules](functional-classes.md); the native registries also total 60, 48 over
TypeScript, ten over stylesheets and two over folders.
`no-module-level-store` and `one-export-per-file` remain off in recommended. Detection lives in
`native/src/rules/`, tested there with oxc's parser.
The thin host bridge reports native diagnostics. Real fixture and host coverage live in
`__tests__/Native/conformance.test.ts` and `__tests__/Plugin/host.test.ts`.

## Reads

### H1 — reading a store through `getData()` in render

**Wrong**

<!-- example:file examples/wrong/no-get-data-in-render/Counter.tsx -->
```tsx
import {AntiHookComponent, Carburetor} from '@react-carburetor/core';

const store = new Carburetor({count: 0});

export class WrongCounter extends AntiHookComponent {
    public render() {
        const {count} = store.getData();
        return <span>{count}</span>;
    }
}
```


**Why it is silent.** `getData()` returns the raw state. Nothing is tracked, so the component
never subscribes. It renders the correct value once and then stays frozen forever — there is no
error, no warning, just a number that stops moving.

**Right**

<!-- example:file examples/hazards/reads/H1/UseCarburetor.tsx#doc -->
```tsx
const {count} = this.useCarburetor(todoCarburetor);
```

**Rule** `no-get-data-in-render` — **error**.

**Detection.** A `.getData()` call whose immediately enclosing function *is* the render method
of a class extending a component base. "Immediately enclosing" is the whole point: a call inside
`onClick={() => store.getData()}` sits in another function and runs after the commit, where
`getData()` is correct. The one exception is a callback a synchronous method runs on the spot —
`map`, `filter`, `forEach`, `reduce`, `sort` and friends — which is render code and is treated as
such, because building a list with `ids.map(...)` is the ordinary way to render one.

The rule's fixed-name recognition is syntactic. Render is recognised by the fixed method name `render`; project-specific helper methods and custom class names are not configurable.

**False positives.** `getData()` is legitimate in event handlers, effects and outside components,
and none of those are reported. A store passed into a free function that calls `getData()` cannot
be followed and is out of scope.

### H2 — reading a computed through `get()` in render

**Wrong**

<!-- example:file examples/wrong/no-computed-get-in-render/Counter.tsx#doc -->
```tsx
return <span>{visibleCount.get()}</span>;
```

**Why it is silent.** Same as H1: `get()` returns the memoized value and registers no
subscription, so the component never hears that the derived value changed.

**Right**

<!-- example:file examples/hazards/reads/H2/UseComputed.tsx#doc -->
```tsx
const count = this.useComputed(visibleCount);
```

**Rule** `no-computed-get-in-render` — **error**.

**Detection.** A `.get()` call **with no arguments** in render, by the same "runs during render"
rule as H1. The argument count is the discriminator: `IComputed.get()` takes none, while
`Map.get(key)`, `FormData.get(name)` and every other `get` worth confusing it with needs a key.
That works across files, which resolving an identifier back to a `computed(...)` initialiser would
not.

**False positives.** A zero-argument `.get()` on something that is not a computed — a wrapper of
your own, say. Rare in render, and the message names the assumption so the report is easy to
judge.

### H3 — reading a computed inside another computed through `get()`

**Wrong**

<!-- example:file examples/wrong/no-computed-get-in-computed/Total.ts#doc -->
```ts
export const total = computed(() => visibleCount.get() * 2);
```

**Why it is silent.** The body receives a `read` function that registers dependencies. A direct
`get()` bypasses it, so `total` records no dependency on `visibleCount`, is never invalidated,
and returns a stale value for the rest of the process's life. This one was a real bug in the
engine's own history and is the single most silent hazard in the list.

**Right**

<!-- example:file examples/hazards/reads/H3/ComputedRead.ts#doc -->
```ts
export const total = computed(read => read(visibleCount) * 2);
```

**Rule** `no-computed-get-in-computed` — **error**.

**Detection.** Inside the callback passed to `computed(...)` or `keyedComputed(...)`: a zero-argument `.get()` call or any
`.getData()` call, on anything other than the callback's own reader parameter (whatever it is
named). Nesting is handled by taking the innermost enclosing `computed(...)` call.

**False positives.** Low, thanks to the argument count: `titles.get(read(current).id)` inside a
computed is not reported, and neither is `when.getTime()`.

### H4 — calling `useCarburetor` outside render

**Wrong**

<!-- example:file examples/wrong/no-use-carburetor-outside-render/Handler.tsx#doc -->
```tsx
private onClick = () => {
    const data = this.useCarburetor(todoCarburetor);

    todoCarburetor.toggle(data.orderIds[0]);
};
```

**Why it is silent.** The read returns current data but records nothing: outside a render attempt
the engine attributes it to no render, so it can never alter what any render established — a
handler read cannot pollute the next render either. The component simply never subscribes to what
was read there and keeps showing the value it first rendered, with no error.

**Right.** Read in render and use the value, or use `getData()` in the handler, where no
subscription is wanted.

**Rule** `no-use-carburetor-outside-render` — **error**.

**Detection.** `this.useCarburetor(...)` / `this.useComputed(...)` inside a method or class
property of an `AntiHookComponent` subclass that is not `render` and not called from render.

**False positives.** A render helper method the rule cannot recognise as such; render helpers
are not configurable.

### H5 — tracked data escaping render

**Wrong**

<!-- example:file examples/wrong/no-escaping-tracked-data/Escape.tsx#doc -->
```tsx
const data = this.useCarburetor(todoCarburetor);

this.lastData = data;                       // kept across renders

```

**Why it is silent.** The returned value is a proxy over the state at that moment. Read it
after commit and nothing is tracked; read it after a branch was replaced and the proxy may
point at data that is no longer in the store. Both produce a plausible-looking wrong value
rather than an error.

**Right.** Read the leaf you need in render and close over the primitive, or call `getData()`
in the handler.

**Rule** `no-escaping-tracked-data` — **warn**.

**Detection.** A binding whose initialiser is `this.useCarburetor(...)` in render, then either an
assignment of that name to a member of `this`, or a reference to it from a function that does not
run during the render (the same synchronous-callback distinction as H1, so a `map` callback is
not an escape). Only whole bindings count: `const {title} = this.useCarburetor(store)` extracts a
leaf, usually a primitive carrying no proxy, so destructuring is left alone. References are
matched inside the declaring render's source range, which keeps a same-named local in another
method from being mistaken for the tracked one — the rule has no scope analyser.

**False positives.** Real. Closing over tracked data in a handler is often harmless because the
handler runs while that render is still current. `warn`, not `error`, for that reason.

### H28 — a live view handed to a child gated by props comparison

**Wrong**

<!-- example:file examples/wrong/_unlinted/h28/LiveView.tsx#doc -->
```tsx
private readonly todos = this.connect(() => this.props.carburetor);

public render() {
    return <MemoRow todos={this.todos.items} />;   // a branch of the live view
}
```

`MemoRow` is wrapped in `React.memo` or extends `AntiHookComponent` — anything that compares props
shallowly. Passing the view itself instead of a branch is the same mistake.

**Why it is silent.** The view's reference never changes, so the child's props compare as unchanged
every time: it bails out forever and keeps its first render. A child that reads the captured view
in its own render records nothing — the read happens outside the owner's render attempt — so no
subscription covers what it sees. Nothing errors anywhere.

**Right.** A Carburetor-aware child reads the store itself: pass the carburetor and an identity as
props, and let the child declare its own `connect()` or `useCarburetor`. An external child gets a
`connectSelection()` snapshot — detached plain data whose identity changes only when the selected
content changes.

**Rule** Selections detach ordinary plain objects, arrays, Map, Set and Date values. Development reports an opaque live facade that cannot be detached, once per selection; project its fields instead.

## Writes

### H6 — writing through `draft` without publishing

**Wrong**

<!-- example:file examples/wrong/require-emit-after-draft-write/Toggle.ts#doc -->
```ts
public toggle = (id: string) => {
    this.draft.items[id].done = !this.data.items[id].done;
};
```

**Why it is silent.** The data changes and nobody is notified, so the UI keeps showing the old
value until some unrelated write happens to wake the same subscribers. Development reports it
through `diagnostics`, but only for code paths that actually ran.

**Right**

<!-- example:file examples/hazards/writes/H6/Publish.ts#doc -->
```ts
public toggle = (id: string) => {
    this.draft.items[id].done = !this.draft.items[id].done;

    this.emitUpdate();
};
```

**Rule** `require-emit-after-draft-write` — **error**.

**Detection.** In a class extending a store base: a method containing a write through
`this.draft` — assignment, update-assignment, `delete`, or an in-place array method, all four
forms — and no `this.emitUpdate()`, `this.emitSoon()`, `this.emitByKey()` in the same method, and
no enclosing `this.update(...)` callback. One report per method, on its first unpublished write.

`preEmit` is exempt: `emitUpdate` calls it right before notifying, so deriving state there is what
it is for and calling `emitUpdate()` inside it would recurse. The exemption travels along `this.x()`
calls out of `preEmit`, because a helper it delegates to is in the same position — the demo's
`countStats` and `sortItems` are exactly that shape, and the rule found them before the exemption
existed.

**False positives.** A method that deliberately leaves publishing to its caller and is not reachable
from `preEmit`. Suppress the diagnostic with a disable comment, or turn this rule off by severity.

### H7 — writing to `this.data` directly

**Wrong**

<!-- example:file examples/wrong/no-direct-data-write/SetTitle.ts#doc -->
```ts
public setTitle = (title: string) => {
    this.data.title = title;

    this.emitUpdate();
};
```

**Why it is silent.** A direct write records no path. If the draft was not touched and no draft paths were recorded, `emitUpdate` publishes a wildcard and invalidates the whole store. A no-op draft access suppresses that emission; with mixed direct and recorded draft writes, only recorded paths are published, so the direct write can be missed.

**Right.** Prefer `this.update(draft => ...)` or `setData(...)`. If a direct write is deliberate, call `markAllChanged()` before `emitUpdate()` to publish a wildcard, especially when mixing it with draft writes.

**Rule** `no-direct-data-write` — **warn**.

**Detection.** An assignment, update-assignment, `delete` or mutating method call whose object
chain starts at `this.data` inside a `Carburetor` subclass.

**False positives.** Deliberate raw writes followed by `markAllChanged()` and an emission are intentional, but the warning is still useful: prefer `update()` or `setData()` when possible.

### H8 — mutating `getData()` from outside the store

**Wrong**

<!-- example:file examples/wrong/no-external-data-mutation/GetData.ts#doc -->
```ts
todoCarburetor.getData().items[id].done = true;
```

**Why it is silent.** No tracked write path or notification is produced, so subscribers can remain
stale until another update. `getData()` exposes live data, but history maintains owned snapshots
rather than sharing ordinary plain-data leaves: arbitrary raw mutations are not recorded as
history steps, so do not expect undo/redo to capture them.

**Right.** Add a method to the carburetor and write through `draft` there. State changes belong
to the store that owns the state.

**Rule** `no-external-data-mutation` — **error**.

**Detection.** A write whose object chain starts at a `.getData()` call, anywhere outside the
class that owns it.

**False positives.** Low.

### H9 — mutating data returned by `useCarburetor`

**Wrong**

<!-- example:file examples/wrong/no-tracked-data-mutation/Mutate.tsx#doc -->
```tsx
const data = this.useCarburetor(todoCarburetor);

(data.items as Record<string, {done: boolean}>).a.done = true;
```

**Why it is silent.** Plain-object and array reads are guarded by runtime proxies, so a cast does
not bypass their mutation traps. Native/opaque leaves are not wrapped in the same way; unsafe
mutations of those values may succeed without tracked writes. The data is deeply read-only in the
type surface, but casts are not a general runtime escape hatch.

**Right.** Call a method on the carburetor.

**Rule** `no-tracked-data-mutation` — **error**.

**Detection.** A write whose object chain starts at an identifier bound to
`this.useCarburetor(...)`, including through an intermediate cast or destructured object.

**False positives.** Low.

### H10 — mutating an untrackable value reached through `draft`

**Wrong**

<!-- example:file examples/wrong/no-untrackable-draft-mutation/Index.expected.no-untrackable-draft-mutation.no-closure-in-update.ts#doc -->
```ts
this.update(draft => {
    draft.index.set(id, 1);      // index is a Map
});
```

**Why it is silent.** It no longer is: reaching for an untrackable value through `draft`
records the path it came from, so the subscribers of `index` are notified. Before that fix the
write was lost entirely. What remains is a precision cliff — the whole `index` is invalidated,
whatever changed inside it — and the trap that the same mutation through `this.data` still
invalidates the entire store.

**Right.** Replace the value (`draft.index = next`) or keep plain data in the store.

**Rule** `no-untrackable-draft-mutation` — **warn**.

**Detection.** A call to a fixed set of known mutating method names on a member chain rooted at
`this.draft` or at the `draft` parameter of `this.update(...)`. Without type information the rule
cannot tell a `Map` from an object with a method called `set`, so the method-name heuristic is
intentionally limited.

**False positives.** A class instance of your own with a method whose name matches the fixed
mutation heuristic can be reported; without type information the rule cannot distinguish it.

### H11 — writing to a store from render

**Wrong**

<!-- example:file examples/wrong/no-store-write-in-render/MarkSeen.tsx#doc -->
```tsx
public render() {
    todoCarburetor.markSeen();       // writes and emits

    return <div/>;
}
```

**Why it is silent.** With the default synchronous scheduler the write notifies subscribers
during render. In the lucky case it re-renders the component that is currently rendering — an
extra pass, or a loop that React reports as a maximum-update-depth error far away from the
cause. In the unlucky case an abandoned concurrent render has already changed the state.

**Right.** Write in `useEffects`, in an event handler, or in a resource load.

**Rule** `no-store-write-in-render` — **error**.

**Detection.** A call in render on something the file identified as a store, with a method name
outside the read allow-list (`getData`, `getVersion`, `getUID`, `getLastError`, `snapshot`,
`toJSON`, `read`, `get`, `suspend`, `getEntry`).

A store is identified by evidence: whatever is passed to `this.useCarburetor(...)`,
`this.useComputed(...)` or `this.useResource(...)` anywhere in the file is one, matched by the
source text of that argument. A component that writes to a store it never reads is not detected.

`suspend()` is in the allow-list even though it writes. It marks the resource pending and defers
the notification to a microtask precisely because a render must not notify, and it is *designed*
to be called from render — the rule reported the library's own Suspense test before this was fixed.

**False positives.** A store method that only reads and is not in the allow-list.

## Lifecycle

### H12 — overriding a lifecycle method without calling `super`

**Wrong**

<!-- example:file examples/wrong/require-super-in-lifecycle/Mount.tsx#doc -->
```tsx
public componentDidMount(): void {
    this.load();
}
```

**Why it is silent.** The base class does the real work there: `componentDidMount` commits
subscriptions and runs effects, `componentDidUpdate` also re-runs them, `componentWillUnmount`
releases both, `shouldComponentUpdate` is the props gate. Skipping `super` disables exactly
one of those, so the component renders correctly on mount and then never updates, or leaks
every subscription it ever made. In a production build nothing reports this. In development a
diagnostic fires: a `componentDidMount` override that never called `super.componentDidMount()`
is reported at the next entry into a base lifecycle (the first `componentDidUpdate` or the
unmount), because checking earlier would fire on discarded concurrent renders; only prototype
overrides are covered.

**Right**

<!-- example:file examples/hazards/lifecycle/H12/SuperCall.tsx#doc -->
```tsx
public componentDidMount(): void {
    super.componentDidMount();

    this.load();
}
```

Better still: override `useEffects` / `unUseEffects`, which exist so that the lifecycle does not
have to be touched.

**Rule** `require-super-in-lifecycle` — **error**.

**Detection.** In a class extending a component base: a method named `componentDidMount`,
`componentDidUpdate`, `componentWillUnmount` or `shouldComponentUpdate` with no
`super.<sameName>(...)` call anywhere in it — a call to a *different* super method does not count.
`shouldComponentUpdate` additionally reports a super call whose value is discarded: the result has
to reach a `return`, directly or through a variable.

**False positives.** A deliberate replacement of the props gate
(`shouldComponentUpdate() { return true; }`) is a conscious choice; the rule is silenced per
line by a disable comment, which is the right amount of friction for something this easy to
get wrong.

### H13 — declaring a lifecycle method as a class property

**Wrong**

<!-- example:file examples/wrong/no-lifecycle-class-property/Field.tsx#doc -->
```tsx
public componentDidMount = () => {
    super.componentDidMount();       // reachable, but the base method is shadowed anyway

    this.load();
};
```

**Why it is silent.** A class field is installed on the instance and shadows the prototype
method for good. Any base implementation that React would have called through the prototype is
gone, and in an earlier version of this library that silently disabled every effect in the
component — the field initializer ran after the constructor had wired things up. The component
looks completely normal.

**`render` is not silent.** The base constructor installs `render` as a non-configurable own
accessor, so a class-field `render` is not merely discouraged: redefining a non-configurable
property as a field throws a `TypeError` at construction, before the component ever renders. The
other lifecycle names in this list stay silently shadowed, which is why the rule still matters
for them.

**Right.** Declare lifecycle methods as methods. Class properties are for handlers.

**Rule** `no-lifecycle-class-property` — **error**.

**Detection.** A `PropertyDefinition` in an `AntiHookComponent` subclass whose key is a React
lifecycle name or `render`.

**False positives.** None worth the name.

### H21 — building a handler in render

**Wrong**

<!-- example:file examples/wrong/no-handler-created-in-render/Rows.expected.no-handler-created-in-render.x2.tsx#doc -->
```tsx
<>
    <TodoRow onToggle={() => this.toggle(id)}/>
    <TodoRow onToggle={this.toggle.bind(this)}/>
</>
```

**Why it is silent.** Both produce a new function on every render of the parent. The child's
props therefore always compare as changed, `shouldComponentUpdate` never bails out, and the
props gate — the thing that stops a parent render from cascading down the tree — quietly stops
working. Nothing breaks; the app just re-renders as much as it would have without the library.

**Right**

<!-- example:file examples/hazards/lifecycle/H21/StableHandler.tsx#doc -->
```tsx
class Parent extends AntiHookComponent {
    @bind
    protected onToggle(): void { /* ... */ }

    public render() {
        return <TodoRow onToggle={this.onToggle}/>;
    }
}
```

When the handler needs a per-row argument, let the child pass it back (`onToggle(id)`) or give
the child the id as a prop and let it call the store itself — that is what the demo does.

**Rule** `no-handler-created-in-render` — **warn**.

**Detection.** In `render` of an `AntiHookComponent` subclass: a JSX attribute whose value is an
arrow function, a function expression, or a `.bind(...)` call, on a component element (an
element whose name starts with an uppercase letter). DOM elements are excluded: a fresh
`onClick` on a `<button>` costs an attribute update, not a subtree render. Component prop callbacks
belong to H21 rather than H30's module-level extraction advice.

**False positives.** Deliberate for cheap leaf children. `warn`; suppress the diagnostic or turn
the rule off by severity when this trade-off is intentional.

### H22 — passing an unbound method as a value

**Wrong**

<!-- example:file examples/wrong/require-bind-for-passed-method/Row.tsx#doc -->
```tsx
export class Row extends AntiHookComponent<{carburetor: Todos; id: string}> {
    protected onToggle(): void {
        this.props.carburetor.toggle(this.props.id);       // `this` is undefined here
    }

    public render() {
        return <button onClick={this.onToggle}>toggle</button>;
    }
}
```

**Why it is silent.** It is not silent at runtime — it throws when the handler fires — but it
is invisible until someone clicks, and the fix people reach for (`.bind(this)` in render, an
inline arrow) is H21. So the rule exists to point at `@bind` rather than at either workaround.

**Right.** Decorate the method with `@bind`, which binds once per instance and keeps the method
on the prototype.

**Rule** `require-bind-for-passed-method` — **error**.

**Detection.** A reference to `this.<name>` used as a value (a JSX attribute, a call argument,
an assignment) inside a class extending `AntiHookComponent`, where `<name>` is declared in that
class as a method, is not decorated with `@bind`, and is not a property holding an arrow
function.

**False positives.** A method that never touches `this`. The rule only reports methods whose
body contains `this`.

**Note.** `typescript/unbound-method` (and `@typescript-eslint/unbound-method`) covers the same
ground without seeing the decorator, so it reports correct `@bind` usage as an error. This
repository turns that rule off and relies on this one instead; consumers using `@bind` should do
the same.

## Effects

### H14 — an async effect body

**Wrong**

<!-- example:file examples/wrong/no-async-effect/Load.tsx#doc -->
```tsx
protected useEffects(): void {
    this.useEffect('load', async () => {
        await todoResource.load();
    }, []);
}
```

**Why it is silent.** Whatever the effect returns is treated as its cleanup. An async function
returns a promise, which is not a function, so the cleanup is dropped: the effect can never
tear itself down, and the abort it was supposed to perform on unmount never happens. Nothing
warns, because returning nothing is also legal.

**Right**

<!-- example:file examples/hazards/effects/H14/ResourceEffect.tsx#doc -->
```tsx
class TodoResource extends ResourceCarburetor<TTodo, [{id: string}]> {
    constructor() {
        super(loadTodo);
    }
}

const todoResource = new TodoResource();

class TodoList extends AntiHookComponent<{id: string}> {
    @bind
    private stopLoading(): void {
        todoResource.abort();
    }

    protected useEffects(): void {
        this.useEffect('load', () => {
            void todoResource.load({id: this.props.id});
            return this.stopLoading;
        }, [this.props.id]);
    }
}
```

The resource owns each request's controller and supplies its signal to the loader. `abort()` cancels
the active request for the resource as a whole (not just this effect's request); stale settlements
are ignored, cancellation of the active request returns the resource to Idle, and abort is a no-op
when no request is active. Do not have competing owners independently cancel a shared resource.

**Rule** `no-async-effect` — **error**.

**Detection.** The second argument of `this.useEffect(...)` is an `async` function, or a function
whose body returns a call to an `async` function without a cleanup return.

**False positives.** Low for the `async` keyword case; the "returns a promise" case is limited
to a directly returned call expression of a function declared `async` in the same file. The name is
resolved lexically: a nearer binding with the same name that is not `async` shadows the outer one.
Only `this.useEffect(...)` is checked, never a `useEffect` method of another object.
The returned callee is resolved to its actual binding through the semantic model, so only a binding that
declares an async function (a declaration, or a variable initialised to an async function) is reported;
parameters, imports and non-function initialisers of the same name are not.

### H15 — two effects sharing a name in one component

**Wrong**

<!-- example:file examples/wrong/no-duplicate-effect-name/Names.tsx#doc -->
```tsx
this.useEffect('effect', subscribeToSocket, [url]);
this.useEffect('effect', startTimer, [interval]);
```

**Why it is silent.** The name is the effect's identity: its deps and its cleanup are stored
under it. The second registration overwrites the first one's record, so the first effect's
cleanup is lost and its deps comparison starts answering for the second. The symptom is a
listener that is never removed, appearing much later as a leak.

**Right.** Give every effect in a component a distinct name.

**Rule** `no-duplicate-effect-name` — **error**.

**Detection.** Two `this.useEffect(...)` calls with the same string-literal name within the
same class. Non-literal names are skipped.

**False positives.** None for literals. A name built at runtime cannot be checked and is not
reported.

### H16 — a dependency used in the body but missing from `deps`

**Wrong**

<!-- example:file examples/wrong/require-effect-deps/Missing.tsx#doc -->
```tsx
this.useEffect('connect', () => connect(this.props.url), []);
```

**Why it is silent.** The effect runs once with the first `url` and never again. The component
re-renders with the new prop and the effect keeps holding the old connection. Exactly the
`exhaustive-deps` class of bug, minus the hook.

**Right**

<!-- example:file examples/hazards/effects/H16/EffectDeps.tsx#doc -->
```tsx
this.useEffect('connect', () => connect(this.props.url), [this.props.url]);
```

**Rule** `require-effect-deps` — **warn**.

**Detection.** Member expressions rooted at `this.props` or `this.state`, read inside the effect
body and not covered by the `deps` array. Comparison is by source text, and a dependency covers
everything below it: `[this.props.user]` satisfies a read of `this.props.user.name`. Values that are
not `this.props`/`this.state` (module-level stores, imported constants) are out of scope — a store
is not a dependency, it is subscribed to.

Only an inline function body is analysed. `this.useEffect('load', this.props.carburetor.loadData, [])`
passes a reference whose body is in another file, and reporting the reference itself would fire on a
pattern this library recommends — passing a stable bound method instead of building a closure every
render. The demo does exactly that, and the rule reported it before this narrowing.

**False positives.** Real, as in every exhaustive-deps implementation: a prop read inside a nested
callback that intentionally sees the latest value. `warn`, with a disable comment as the escape.

## Transactions, SSR and boundaries

### H17 — an async transaction body

**Wrong**

<!-- example:file examples/wrong/no-async-transaction/Transaction.ts#doc -->
```ts
await transaction(async () => {
    await save();

    profileCarburetor.setName(name);
});
```

**Why it is silent.** The batch is open only while the body runs synchronously. At the first
`await` the body returns a promise, `transaction` closes the batch, and every write after the
await is delivered separately — the batching silently does nothing. Development reports it;
the rule catches paths that never ran.

**Right**

<!-- example:file examples/hazards/boundaries/H17/SyncTransaction.ts#doc -->
```ts
await save();

transaction(() => {
    profileCarburetor.setName(name);
});
```

The same applies to `this.update(draft => ...)`: it publishes when the callback returns, so an
async callback publishes at the first `await` and leaves everything written afterwards
unpublished. The rule covers both call shapes.

**Rule** `no-async-transaction` — **error**.

**Detection.** The argument of `transaction(...)` or `this.update(...)` is an `async` function
or a function containing an `await`. A bare `transaction()` counts only when the name resolves to a
value import from `@react-carburetor/core`; the same name from another module, or a local or parameter
binding that shadows the import, belongs to somebody else's API.

**False positives.** None known: both APIs are documented as synchronous.

### H18 — a module-level store in a project that uses scopes

**Wrong**

<!-- example:file examples/wrong/_unlinted/h18/ModuleStore.ts#doc -->
```ts
export const todoCarburetor = new TodoCarburetor(getInitialData());
```

**Why it is silent.** On a server this instance is shared by every request in the process: one
user's state leaks into another's render. Locally, with one user, it behaves perfectly. This is
the only hazard in the catalogue whose symptom appears exclusively in production.

**Right.** Create stores through `CarburetorScope` and resolve them by token in
`ScopedAntiHookComponent`.

**Rule** `no-module-level-store` — **off by default**.

**Detection.** A module-level `new <X>Carburetor(...)` where `<X>Carburetor` extends
`Carburetor` or `ResourceCarburetor`. Enabled by setting the rule's severity, intended for
projects that render on a server.

**False positives.** By design: a module-level store is the correct and recommended pattern in
a client-only app. Off unless the project opts in, rather than nagging every consumer.

### H19 — untrackable values in store data

**Wrong**

<!-- example:file examples/wrong/no-untrackable-store-data/Map.ts#doc -->
```ts
export interface IData {
    index: Map<string, number>;
}
```

**Why it is silent.** Tracking treats native `Map`, `Set`, `Date` and class-instance leaves
coarsely; in-place draft mutation invalidates at the whole leaf, and direct `this.data` mutation
has no precise tracked path. `CarburetorHistory` owns its `Map`, `Set` and `Date` endpoints and
supports undo/redo for them. Ordinary `snapshot()` copies plain objects and arrays but keeps `Map`, `Set` and `Date` leaves by reference; it is not the owned history capture. It does not generically clone arbitrary mutable class instances.

**Right.** Keep plain objects and arrays in the store; convert at the edges.

**Rule** `no-untrackable-store-data` — **warn**.

**Detection.** In a type annotation of a store's data interface, or in the initial-data factory
of a `Carburetor` subclass: a `Map`/`Set`/`Date`/`WeakMap`/`WeakSet` type reference or `new`
expression. Purely syntactic, so it sees the declared shape only.

**False positives.** A `Date` in a store is common and sometimes deliberate. `warn`; the rule
has no per-type allow-list.

### H20 — a subscription nobody disposes of

**Wrong**

<!-- example:file examples/wrong/require-subscription-disposal/Subscribe.ts#doc -->
```ts
todoCarburetor.subscribe(() => log(todoCarburetor.getData()));
```

**Why it is silent.** The carburetor holds the callback, and the callback holds whatever it
closed over, for the lifetime of the store. Nothing fails; memory grows and the callback keeps
firing after the thing it served is gone.

**Right**

<!-- example:file examples/hazards/boundaries/H20/Watch.ts#doc -->
```ts
const stop = todoCarburetor.watch(selectTodos, onTodosChanged);

// In the owning object's cleanup:
stop();
```

For a component-owned history recorder, disconnect it during cleanup:

<!-- example:file examples/hazards/boundaries/H20/History.tsx#doc -->
```tsx
this.history.disconnect();
```

It releases the history subscriptions. Components' own `useCarburetor` subscriptions are released by the component lifecycle.

**Rule** `require-subscription-disposal` — **warn**.

**Detection.** A `.subscribe(...)` call whose returned id is discarded — the call is an expression
statement — and which passed no `id` option; likewise a `.watch(select, onChange)` or
`.watch(onChange)` statement on anything but `this`, whose disposer is discarded (literal arguments,
as in `fs.watch('dir')`, are another API and are not reported), and a `storeEffect(...)` statement, whose
disposer would also stop the effect and run its last cleanup. An explicit `{id}` means the caller kept a handle and
can release or replace the subscription by it, which is exactly how the engine subscribes components
and computed values. Options the rule cannot see into — a forwarded parameter, a helper's result,
an object spreading other options — may carry the caller's id and are not reported. That
discriminator is what keeps the rule off the library's own code without needing an exemption list.

**False positives.** A deliberately process-long subscription — logging, persistence — is a
legitimate case, which is why this is a `warn`.

## Cached resources

`ResourceCache` adds a layer with hazards of its own. H23 and H26 are implemented by the shared
rules H8 and H11 respectively.

### H23 — writing through a cache entry

**Wrong**

<!-- example:file examples/wrong/no-external-data-mutation/CacheEntry.ts#doc -->
```ts
userCache.getEntry(id).data.name = 'edited';
```

**Why it is silent.** `getEntry` returns a fresh view object, which makes the write look local — but
the `data` inside it is the object every reader of that entry sees. So the edit reaches every
component without a path being recorded and without anyone being notified, and the next refresh
replaces it without warning.

**Right.** Change it on the server and `invalidate(args)`, or keep edited state in a store of your own.

**Rule** `no-external-data-mutation` — **error**, the same rule as H8: both `getData()` and
`getEntry()` hand out live state.

**Status (round-3 review, R3-10).** Reassessed and kept as documentation-plus-lint, not changed to a
runtime-wrapped return: `getEntry()`'s `data` field would need to become a read proxy, but the view is
built and read on every `useResource()` render — a hot path — and a wrapper rebuilt there would need
its own per-entry memoization to avoid a fresh object identity (and a broken `shallowEqual` prop gate)
on every read. Reusing `createReadProxy` also does not fit `T`'s shape here: it is unconstrained
(primitives, `Map`/`Set`, class instances are all legal resource payloads), and it needs the reading
side's own `TPathRecorder`, which `getEntry()`'s call sites do not have. A `data: TReadonly<T>` type
change was considered too: for a generic, unconstrained `T` it does not cleanly narrow `IResourceView<T>`
against the `data: T` it inherits from `IResourceEntry<T>`, so every generic call site would need to
either widen or cast. Freezing the stored object at write time was also considered and rejected: this
engine deliberately refuses to wrap frozen branches during tracked reads instead of serving one (see
`createReadProxy`'s own "Frozen data is refused, not wrapped" rule) — freezing resource data would make
a plain `useCarburetor(cache)` read into `entries.<key>.data` throw in development, trading one hazard
for a worse one. `no-external-data-mutation` catches the documented `getEntry(...).data.x = ...` shape
already; a regression test pins the current mutable-escape behavior so a later change cannot alter this
contract by accident. See `docs/reviews/js-review-round-3-2026-09-23.md`, R3-10.

### H24 — arguments that cannot become a key

**Wrong**

<!-- example:file examples/wrong/_unlinted/h24/CacheArgs.ts#doc -->
```ts
userCache.load({id, onDone: () => refresh(id)});
```

**Why it is silent.** The key is the arguments serialised as JSON. In a production build a
function or a symbol disappears, so two different argument sets collapse into one key and share
an answer; a circular argument fails JSON serialization and the handle rejects with that error.
In development the default key derivation rejects such arguments before a request starts:
`load`/`refresh` return a rejected Promise (the error surfaces on `await`/`.catch`, never as a
synchronous throw) with a `TypeError` pointing at the `key` option. Either way it looks like the
cache misbehaving rather than like the arguments being wrong.

**Right.** Pass only data. Callbacks belong to the caller, not to the cache key.

**Rule** `no-unserializable-cache-args` — **warn**, not implemented yet. Detectable when the argument
is an object literal with a function property or a shorthand method.

### H25 — a mutation that forgets to invalidate

**Wrong**

<!-- example:file examples/wrong/_unlinted/h25/Invalidate.ts#doc -->
```ts
await api.renameUser(id, name);
// nothing else
```

**Why it is silent.** The cached entry still holds the old name and is still fresh, so every component
reading it keeps showing what the server no longer says — until the lifetime runs out, which may be
half a minute or never.

**Right.** `userCache.invalidate(id)` after the server accepted the write, or `invalidateWhere()` /
`invalidateAll()` when the change is broad.

**Rule** `require-invalidate-after-mutation` — **off by default**, not implemented yet. Any rule here
must guess which calls are mutations, so it would need a configured list of loader names and would be
opt-in.

### H26 — loading from render

**Wrong**

<!-- example:file examples/wrong/no-store-write-in-render/CacheLoad.tsx#doc -->
```tsx
public render() {
    void userCache.load(this.props.id);

    return <span>{userCache.getEntry(this.props.id).data?.name}</span>;
}
```

**Why it is silent.** `load` writes the pending state, which notifies subscribers in the middle of the
render — the hazard H11 describes, reached through the cache instead of a store method.

**Right.** `this.useResource(userCache, id)`, which reads in render and fetches after the commit.

**Rule** `no-store-write-in-render` — **error**, implemented as H11's rule. It recognises
resource writes such as `load`, `refresh`, `invalidate` and `forget`.

### H27 — a lifetime longer than the data's truth

**Wrong**

<!-- example:file examples/wrong/_unlinted/h27/Lifetime.ts#doc -->
```ts
export const draftCache = new ResourceCache(loadDraft, {ttl: Infinity});
```

**Why it is silent.** An entry the user edits elsewhere in the application stays "fresh" forever, so
the screen keeps showing a version that only the cache still believes in. Nothing fails; the data is
simply wrong, and `invalidate` is the only thing that can rescue it.

**Right.** Give data the user edits a short lifetime, or none at all, and invalidate on write.

**Rule** none. This is a judgement about the data, and a linter has no way to make it.

### H37 — mutable array parameters that are only read

**Wrong**

```text
function labels(items: string[]): string[] { return [...items]; }
```

**Why this matters.** TypeScript catches readonly-to-mutable array incompatibility, but cannot infer
readonly intent for a function accepting a mutable array that only reads it.

**Right.** Use `readonly T[]` or `ReadonlyArray<T>`.

**Rule** `prefer-readonly-array-param` — **off** by default.

**Detection.** A syntactic heuristic for simple identifier `T[]` or `Array<T>` parameters on functions,
methods and arrows, including optional/defaulted parameters. It skips rest/destructured parameters,
bodyless declarations, abstract methods and `.d.ts` files. Constructor properties are skipped;
ordinary constructor parameters are analyzed. Member reads and nonmutator method calls, for-of
iteration, spread into arrays/calls/objects, comparisons, `typeof`/`in` checks and conditions are
safe. Any whole-parameter use in an unapproved position suppresses the report. Nested functions
are scanned under the same policy.

**Fix.** Converts `T[]` to `readonly T[]` and `Array<T>` to `ReadonlyArray<T>`; the change is shallow
and may affect caller assignability. This is opt-in; indirect mutation or retention is not inferred.

## Allocations

Allocation hazards cost work instead of correctness: the value stays right, nothing errors, and the
engine builds function objects it did not need — once per call of a member, or once per instance
where once per module would do. They are catalogued here in the same form, because the cost is as
invisible as a wrong value: nothing fails, the profile just gets slowly worse. Same family as H21,
which is about the props gate a fresh handler defeats; these two are about the allocation itself.

### H29 — a closure inside a member that depends only on the class

**Wrong**

<!-- example:file examples/wrong/require-method-for-closure/Closure.tsx#doc -->
```tsx
const {orderIds, carburetor} = this.props;

return <ul>{orderIds.map((id: string) =>
    <TodoItem key={id} carburetor={carburetor} id={id}/>)}
</ul>;
```

The arrow's only class connection is what `this` could hand it: `orderIds` and `carburetor` are
destructured from `this.props`, and the one value that is not — `id` — arrives as the map callback's
own argument.

**Why it is silent.** Nothing errors and no value is ever wrong. The closure is simply rebuilt on
every call of the member — on every render, when the member is render — and when the result is
handed to a child as a prop, the fresh reference defeats the props gate exactly as H21's handlers
do. The type system cannot see an allocation, and a runtime assertion would have nothing to catch,
because the output is correct every time.

**Right**

<!-- example:file examples/hazards/allocations/H29/BoundMethod.tsx#doc -->
```tsx
@bind
private renderTodoItem(id: string) {
    return <TodoItem key={id} carburetor={this.props.carburetor} id={id}/>;
}

public render() {
    return <ul>{this.props.orderIds.map(this.renderTodoItem)}</ul>;
}
```

The method is declared once; `@bind` keeps it on the prototype and makes it safe to pass as a value
(H22); the map callback's argument flows in as an ordinary parameter.

**Rule** `require-method-for-closure` — **warn**.

**Detection.** An arrow or function expression nested inside the *body* of a member of a component
class, including an arrow-valued field — not itself the member's body. The rule reports only when
the proposed extraction leaves no per-call allocation behind: every capture must either be
this-derived (a `this.props` chain,
destructured or plain), which the method re-reads from `this`, or — only when the closure is a
directly-called helper rather than a callback handed somewhere — a never-written local that becomes
a method parameter, since a parameter carries the value at call time where the capture froze it. A
capture the closure writes blocks the report outright. The message names the recipe: re-read the
this-derived values from `this` inside it, take the plain locals as parameters, decorate with `@bind`
when the closure is handed over as a value. A closure that does nothing but forward to `this.<name>`
gets shorter advice — pass the method itself, bound once.

Scope is component classes only: a direct `extends AntiHookComponent`/`ScopedAntiHookComponent`, or
a base declared in the same file; store classes are never analysed. Component-element JSX attributes
stay H21's; DOM-element ones are this rule's. Callbacks passed to `useEffect`, `update`,
`transaction` and `computed` are left to the error-level rules that inspect those bodies, and a
closure that runs in render and calls `useCarburetor` or `getData` is left to the render-scoped
rules, which would lose their subject if it moved out of render.

**False positives.** The rewrite can change behaviour in one visible way: a DOM handler extracted
into a method re-reads `this.props` at call time, where the closure froze the value at creation.
For callbacks that run during render the two coincide; for a handler that fires after the render
that built it, the method sees current props — the idiomatic behaviour for class components, but a
change, which is why the message names the re-read. The rewrite is also sometimes more verbose than
the allocation it avoids, which is why this is a `warn` to judge rather than an `error` to obey.

### H30 — a member or nested function that belongs at module level

**Wrong**

<!-- example:file examples/wrong/require-module-function/ModuleFn.expected.require-module-function.x3.tsx#doc -->
```tsx
class Counter extends Carburetor<{count: number; items: Item[]}> {
    public increment(): void {
        this.update((draft) => {
            draft.count += 1;
        });
    }

    public completed() {
        return this.items.filter((item) => item.done);
    }
}

function completed(items: Item[]) {
    return items.filter((item) => item.done);
}
```

**Why it is silent.** The results are correct. Each inline function that needs none of its surrounding invocation state is rebuilt unnecessarily; a module-level function can serve all calls.

**Right**

<!-- example:file examples/hazards/allocations/H30/ModuleFns.tsx#doc -->
```tsx
const increment = (draft: {count: number}): void => {
    draft.count += 1;
};

const isDone = (item: Item): boolean => item.done;

class Counter extends Carburetor<{count: number}> {
    public increment(): void {
        this.update(increment);
    }

    public completed() {
        return items.filter(isDone);
    }
}

function completed(items: Item[]) {
    return items.filter(isDone);
}
```

**Rule** `require-module-function` — **warn**.

**Detection.** With `scope: "all"` (the default), nested-function analysis applies throughout the file, including functions nested in module functions and callbacks inside class methods. Arrow functions, function expressions and function declarations are candidates when they do not depend on surrounding function bindings or class context. Their own parameters and locals, module-level names, imports and globals do not require the surrounding invocation. A function’s reference to itself is not an outer capture. Async functions and generators follow the same dependency checks.

A function declared at module level is not a nested-function finding, including a callback passed directly to a top-level call. A function nested inside that callback is considered separately: in `computed(() => items.filter(item => item.done))`, the filter callback is nested.

A nested function that uses a name only in a TypeScript type position is still independent at runtime. Type-only references, including `typeof x` inside a type, do not count as captures. Fresh callbacks passed as component JSX props are H21's responsibility and are excluded here.

Both scopes cover clean callbacks inside classes, including stores and ordinary methods outside render. In particular, `this.update(draft => { draft.count += 1; })` is an H30 finding under both `"all"` and `"classes"`; H32 does not report it because it has no surrounding capture.

`scope: "classes"` suppresses findings outside class bodies. Existing analysis of eligible component methods and function-valued fields remains in place, with its lifecycle, override, decorator, interface-contract and safe-autofix restrictions. Specifically, lifecycle/static names called by React, component-base override points (`useEffects`, `useEffect`, `connect`, `useComputed`, …), and members of classes with `implements` clauses are excluded. Mechanical exclusions remain: constructors, getters/setters, accessors, body-less declarations, `override`, decorated members and computed names. Only eligible `#private` methods and arrow-function fields receive an autofix; public/protected members remain report-only because external references cannot be ruled out. Overloads, function-expression fields, explicit `this` parameters and unsafe reference rewrites are report-only. The fix preserves body source bytes. Nested-function findings are report-only because extraction loses contextual typing and may need explicit parameter types.

**False positives.** A public member may be called from another file, which cannot be resolved; the `implements` exclusion handles visible contracts. Function identity may intentionally be part of data or API behavior. A nested callback may also rely on contextual typing from an enclosing generic; moving it can require promoting or generalizing its signature. H30 is syntactic and can warn even when extraction needs that type adjustment. Disable the diagnostic directly above an intentional case.

### H31 — a function built in render for a DOM handler or a local

**Wrong**

<!-- example:file examples/wrong/no-function-in-render/RenderFn.expected.require-method-for-closure.no-function-in-render.tsx#doc -->
```tsx
return <ul>{items.map((item) =>
    <li key={item.id} onClick={() => this.pick(item.id)}>{item.name}</li>)}</ul>;
```

**Why it is silent.** Nothing breaks. A new function object is allocated on every render and the old one becomes garbage; for a DOM attribute the worst immediate effect is one cheap attribute update. The cost is the pattern: render bodies fill up with per-call helpers and per-item closures, and a component that allocates in render allocates everywhere.

**Right**

<!-- example:file examples/hazards/allocations/H31/BoundMethods.tsx#doc -->
```tsx
@bind
private pick(id: string): void {
    this.props.onPick(id);
}

@bind
private renderRow(item: Item): JSX.Element {
    return <ItemRow item={item} onPick={this.pick}/>;
}

public render() {
    return <ul>{items.map(this.renderRow)}</ul>;
}
```

Declare the handler as a method decorated with `@bind`, bound once per instance. For a per-item handler move the row into a child component that receives the id (here through `onPick={this.pick}`, a stable method reference) and owns its own bound method. This keeps the callback reference stable; inline array callbacks in render are reported too.

**Rule** `no-function-in-render` — **warn**.

**Detection.** In `render` of a component extending `AntiHookComponent` or `ScopedAntiHookComponent`, or a recognized function-component render, report an arrow, function expression, `.bind(...)` call or function declaration created for a DOM-element JSX attribute (including `ref`), a local initializer or a declaration. Conditional/logical expression branches are inspected. Inline arrow/function-expression callbacks of synchronous array methods (`map`, `flatMap`, `filter`, `forEach`, `reduce`, `reduceRight`, `some`, `every`, `find`, `findIndex`, `findLast`, `sort`) are themselves findings; handlers created inside them are separate findings. Parentheses and TypeScript expression wrappers do not hide the callback. Stable references (`ids.map(this.renderItem)`, `ids.map(renderRow)`) are not reported. Component-element props remain H21's territory. At the same source position, H31 yields to H29 or H30; when the covering rule is disabled, H31 reports.

Function-component detection is syntactic: a PascalCase function with JSX in its own return/expression body, or a JSX-returning callback passed first to `memo`, `forwardRef`, `React.memo` or `React.forwardRef`. Nested functions end render scope except synchronous array callbacks. `React.createElement` components in `.ts` are not detected.

**False positives.** A callback in an unfamiliar wrapper may execute synchronously but cannot be recognized; the listed built-in array methods are the supported synchronous callback set. A function intentionally created in render may still be reported because the analysis is syntactic. Suppress an intentional case locally.

### H32 — a closure handed to `update`

**Wrong**

<!-- example:file examples/wrong/no-closure-in-update/Bump.tsx#doc -->
```tsx
public bump(step: number): void {
    this.update((draft) => {
        draft.count += step;
    });
}
```

**Why it is silent.** The update produces the expected value and publishes it correctly. The avoidable cost is the callback object: every call of `bump` allocates a new function that captures `step`. A callback that reads `this` is also tied to its surrounding context.

**Right**

Declare the mutator at module level and pass its values to `update` — no closure, and publication is guaranteed even when the mutation throws:

<!-- example:file examples/hazards/allocations/H32/ModuleMutator.tsx#doc -->
```tsx
const incrementBy = (draft: {count: number}, step: number): void => {
    draft.count += step;
};

class Counter extends Carburetor<{count: number}> {
    public bump(step: number): void {
        this.update(incrementBy, step);
    }
}
```

A body that needs `this` — multi-phase writes — publishes by hand:

<!-- example:file examples/hazards/allocations/H32/DirectPublish.tsx#doc -->
```tsx
public bump(step: number): void {
    this.draft.count += step;
    this.emitUpdate();
}
```

When the mutation can throw, preserve publication of any writes already made:

<!-- example:file examples/hazards/allocations/H32/TryFinally.tsx#doc -->
```tsx
public rename(name: string): void {
    try {
        this.draft.name = normalizeName(name);
    } finally {
        this.emitUpdate();
    }
}
```

`update` invokes `mutate(this.draft, ...args)` and publishes in `finally`. The module-level mutator form keeps the same subscription and transaction behavior and survives a throw. A forgotten publication of the hand-written form is checked by `require-emit-after-draft-write`.

A callback with no surrounding captures belongs to H30 instead:

<!-- example:file examples/hazards/allocations/H32/ModuleCallback.tsx#doc -->
```tsx
const increment = (draft: {count: number}): void => {
    draft.count += 1;
};

class Counter extends Carburetor<{count: number}> {
    public increment(): void {
        this.update(increment);
    }
}
```

**Rule** `no-closure-in-update` — **warn**.

**Detection.** In a member of a class directly extending a recognized store base (`Carburetor` or `ResourceCarburetor`), inspect an arrow or function expression passed to `this.update`. Report it when it captures a parameter or local binding from the surrounding member, uses `this`, or an arrow inherits the enclosing member's runtime `arguments`. An ordinary function expression uses its own `arguments`; nested ordinary functions likewise own theirs, while nested arrows inherit the nearest non-arrow function's `arguments`. Type-only references are ignored. Report at the beginning of the callback.

The callback’s own parameters and locals, module-level bindings, imports and globals are not surrounding captures. A clean inline callback is reported by `require-module-function` (H30), including under `scope: "classes"`; H32 stays silent. `this.update(ref)` does not create a function at the call site and is not reported.

**False positives.** Recognition is syntactic, not type-based: an unrelated class using a recognized base name can look like a store, while aliases and unrecognized intermediate bases can be missed. The rule does not prove that a mutation cannot throw; the rule only points at the needless closure object, and the general answer is a module-level mutator with arguments, while the hand-written `this.draft` + `emitUpdate()` form remains for multi-phase writes. Function identity may intentionally be part of a design, so the rule is a warning and can be suppressed locally.

## Not hazards

These look like the patterns hook linters forbid, and are explicitly fine here. No rule may
report them.

- **Conditional reads.** `if (this.props.expanded) { const d = this.useCarburetor(store); }` is
  supported. There is no slot array and no call-order requirement: a read registers a path, and
  `commitSubscriptions` subscribes to whatever the render actually read. A component that reads
  different stores on different renders unsubscribes from the ones it stopped reading.
- **Reads in a loop.** Same reason.
- **An early `return` in render before a read.** Same reason.
- **Reading the same store twice in one render.** The reads merge into one subscription.
- **`useEffect` behind a condition.** Effects are keyed by name, not by call order. One that a
  `useEffects` pass stops declaring is cleaned up when the pass returns, and runs again, even with
  the same deps, when it is declared again. `useStoreEffect` and `useEvent` work the same way.
- **`getData()` in an event handler, an effect, or outside a component.** That is what it is
  for; only render is the wrong place (H1).
- **A carburetor method that writes without `draft`** when it calls `setData(...)`: replacement diffing records changed leaves/keys when it can, and may record a replacement path for incompatible or large changes; it is not unconditionally a wildcard invalidation.

## H33 — Manual memoization over a store-hook read

Capturing a component-specific value read by `useCarburetorValue`, `useComputedValue` or `useResourceValue` inside `useMemo` or `useCallback` is warned on: the hook already tracks the read and re-renders when it changes. Prefer deriving in the selector or defining a `Computed` and reading it with `useComputedValue`.

## H34 — A hook selector captures render state

An inline selector that captures props or local render bindings is rebuilt and re-executed during rendering. H34 covers only argument 2 (`select`) of `useCarburetorValue(source, select, isEqual?)` and argument 3 (`select`) of `useResourceValue(source, args, select, isEqual?)`; `useComputedValue(computed)` has no selector and is not covered. Prefer selecting the whole record and picking fields during render. Capture-free selectors remain H30’s concern and are not duplicated by H34.

## H35 — A render's component tree deeper than the limit

Building a deep component tree inside one render hides the redraw boundaries: the whole subtree re-renders as one piece, and the props gate and subscriptions cannot cut into it. A render should assemble a shallow tree of components and move the deeper part into a child component, which then re-renders on its own terms.

Only components count as a level: a PascalCase or member name (`<Child>`, `<UI.Card>`). Lowercase DOM tags and fragments (`<>`, `<Fragment>`, `<React.Fragment>`) are not levels, but nesting continues through them, so `<A><div><B/></div></A>` is two levels. JSX inside attributes (`icon={<Icon/>}`, render props) and inside expression children (`{cond && <B/>}`, `{items.map(() => <Row/>)}`) continues the owning element's depth. JSX inside a nested PascalCase component declaration is a render of its own and is not counted; a camelCase helper function is not a render and is not checked.

**Wrong**

<!-- example:file examples/wrong/max-render-depth/DeepTree.expected.max-render-depth.tsx#doc -->
```tsx
<Branch>
    <Twig>
        <Leaf/>
        <Leaf>
            <Vein/>
        </Leaf>
    </Twig>
</Branch>
```

**Why it is silent.** Nothing fails at runtime; the component just re-renders more than it needs to, and the cost grows with every nesting level added in the same render.

**Right.** Extract the inner part into a child component so each render stays shallow; the limit is configured with the `max` option (`{"max": 3}` by default, an integer >= 1).

**Rule** `max-render-depth` — **warn**.

**Detection.** In each render — a `render` method of a class extending a component base, or a functional-component render scope (the same syntactic scope H21/H31 use) — count the maximum number of component elements on any root-to-leaf path. One diagnostic is reported on the element that first exceeds the configured limit; its subtree is not reported again.

**False positives.** The rule is a warning about render shape, not a correctness error: a genuinely static deep tree can be fine. Suppress locally or raise `max` if the structure earns its depth.

### H36 — a second runtime-value export in one file

**Wrong**

```
export const load = () => 1;
export const save = () => 2;
```

**Rule** `one-export-per-file` — **off by default** (opt-in house style; documentation examples and model files legitimately export several values).

**Detection.** Every kind of value export counts: each variable binding including every destructured name, function declarations with an overload set counted once per name, classes, enums, namespaces with runtime content, default exports, `export =`, and each specifier of a local `export {x}` statement. Type and interface exports, type-only export lists, `declare` ambience, `.d.ts` files and re-export barrels are not counted and stay unlimited.

**Why.** One module equals one exported value keeps dependency graphs and import sites readable and makes dead-value elimination trivial. Barrels stay legal.

### H38 — a computed created in render

**Wrong**

<!-- example:file examples/wrong/no-computed-in-render/Count.tsx#doc -->
```tsx
export class Count extends AntiHookComponent {
    render() {
        const count = computed((read) => Object.keys(read(todos).items).length);

        return <b>{this.useComputed(count)}</b>;
    }
}
```

**Why it is silent.** The output is right. A computed keeps its memoized value inside itself, so one
created in render starts empty every time: the body runs on every render, and the component drops its
subscription to the previous value and files a new one.

**Right**

<!-- example:file examples/hazards/reads/H38/Count.tsx#doc -->
```tsx
const count = computed((read) => Object.keys(read(todos).items).length);

export class Count extends AntiHookComponent {
    render() {
        return <b>{this.useComputed(count)}</b>;
    }
}
```

**Rule** `no-computed-in-render` — **error**.

**Detection.** A `computed(...)` or `keyedComputed(...)` call that runs while a component renders: in the
`render` of a component class, in a function component, or in a synchronous callback such as `map` inside
either. A callback that runs later is not render code, so `useMemo(() => computed(...), [])` is not reported.

The factory is known by its name. Under another spelling (`computed as derive`, `Engine.computed`,
`const {computed: derive} = Engine`) it is followed back to its import, from `@react-carburetor/core` or from a
module of your project (a relative path, or `@/`, `~`, `#`), which may re-export it. A renamed re-export of a
barrel imported by a bare module name is not followed. `no-props-in-computed`, `no-computed-get-in-computed` and the
`storeEffect` rules recognise their functions the same way.

**False positives.** Low: a function of another library that is also called `computed`.

### H39 — props or state read in a computed body

**Wrong**

<!-- example:file examples/wrong/no-props-in-computed/Title.tsx#doc -->
```tsx
export class Title extends AntiHookComponent<{id: string}> {
    private readonly title = computed((read) => read(todos).items[this.props.id].title);

    render() {
        return <b>{this.useComputed(this.title)}</b>;
    }
}
```

**Why it is silent.** A computed depends on what its body reads through `read`, and `this.props` is not a
store. The first render is right. When `id` changes, nothing invalidates the value, and the component goes on
showing the title of the previous todo.

**Right**

<!-- example:file examples/hazards/reads/H39/Title.tsx#doc -->
```tsx
const title = keyedComputed((read, id: string) => read(todos).items[id].title);

export class Title extends AntiHookComponent<{id: string}> {
    render() {
        return <b>{this.useComputed(title(this.props.id))}</b>;
    }
}
```

For a value one component uses, `connectSelection` also works: its selector runs on every render.

**Rule** `no-props-in-computed` — **error**.

**Detection.** The first `this.props` or `this.state` in the body of a `computed(...)` or
`keyedComputed(...)` call inside a component class, also as `this['props']` or taken out with
`const {props} = this`. In a `function` inside the body `this` is its own, so it is not reported unless the
function is handed the outer one as its context: `fn.bind(this)`, `fn.call(this)`, `fn.apply(this)`,
`Reflect.apply(fn, this, args)`, `rows.map(fn, this)` and the other array methods with a `thisArg`. A computed created in render is reported by H38
instead.

**False positives.** A prop that never changes during the life of the component.

### H40 — a component class that only displays its props

**Wrong**

<!-- example:file examples/wrong/prefer-function-component/Badge.tsx#doc -->
```tsx
export class Badge extends AntiHookComponent<{label: string}> {
    render() {
        return <span className="badge">{this.props.label}</span>;
    }
}
```

**Why it matters.** An `AntiHookComponent` instance carries what it takes to read stores, run effects and
compare props, and does commit work for it on every update. This component uses only the props comparison,
and `memo` gives a function the same one. The output is identical either way.

2000 rows showing one prop, `@react-carburetor/core` 0.4.0, React 19 production build in jsdom, median of
five processes:

| | Mount | New props | Same props | Memory per row |
|---|---:|---:|---:|---:|
| `memo` function | 26 ms | 5.7 ms | 1.1 ms | 1.7 KB |
| `AntiHookComponent` | 42 ms | 13.6 ms | 1.8 ms | 2.7 KB |

For a component rendered once the difference is a few microseconds; it shows in lists.

**Right**

<!-- example:file examples/hazards/allocations/H40/Badge.tsx#doc -->
```tsx
export const Badge = memo(function Badge({label}: {label: string}) {
    return <span className="badge">{label}</span>;
});
```

The function stays free of hooks. Once the component reads a store, holds state, declares effects or hands out
`@bind` handlers, it is an `AntiHookComponent` (see [Hook-free components](rules.md#hook-free-components)).

**Rule** `prefer-function-component` — **warn**.

**Detection.** A class that directly extends `AntiHookComponent` or `ScopedAntiHookComponent`, whose only member
is `render`, where `this` appears only as `this.props`, and which calls no method or hook and creates no
function in `render`. `React.Component` classes are not reported: they cost about what a function does.

**False positives.** A component somebody holds a `ref` to for its instance, or extends.
