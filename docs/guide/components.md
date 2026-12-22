# Class components

Reading stores in render, passing data to children, handlers and effects.

## When a component needs the class

Write a component that only displays its props as a function, wrapped in `memo` so it keeps skipping renders
with equal props. Extend `AntiHookComponent` when the component reads a store, holds state, declares effects or
hands `@bind` handlers to its children. A component that needs a hook is such a class: hooks are off in
components ([`no-react-hooks-in-components`](../rules.md#hook-free-components)). The rule
[`prefer-function-component`](../hazards.md#h40--a-component-class-that-only-displays-its-props) points out the
classes that need not be one.

## A persistent connection: `connect()`

Read a store in render with `this.useCarburetor(store)` — it works for every store and every
source shape. `connect()` is an optimization for a store fixed for the component's lifetime that
a component reads many times: declared once — a field initializer is the intended call site —
it hands back the same live view object across renders. Its limitations: the view's object/array
kind is fixed at declaration, and a source not resolvable at declaration fixes the object kind
(a later array root fails with a boundary error) — read such stores through `useCarburetor`
instead. A store chosen per render (a prop, a scope lookup) or an array-rooted scoped store is
the usual `useCarburetor` case:

<!-- example:file examples/readme/Core/Connect.tsx#connect -->
```tsx
const renderTodoItem = (id: string): JSX.Element => <TodoItem key={id} id={id} />;

class TodoApp extends AntiHookComponent<ITodoProps> {
    private readonly todos = this.connect(() => this.props.carburetor);

    render() {
        return (
            <>
                <span>Active: {this.todos.activeCount}</span>
                {this.todos.orderIds.map(renderTodoItem)}
            </>
        );
    }
}
```

The declaration itself subscribes to nothing — React can construct an instance and never commit
it, so any side effect there would leak. What each render actually reads is still tracked field
by field, exactly as `useCarburetor` does, so a conditional branch reading a different field next
render still narrows or widens the subscription correctly; only the object identity and the proxy
underneath it are reused across renders. `source` can be a carburetor directly, or a function
resolving one (as above) so a prop swap re-points the connection at the new store. `setData` and
`restore` keep working: the same returned view stays live across a whole-data replacement.

The view's object/array kind is decided once, at declaration, from the source's current root, and a
proxy cannot change kind afterwards: a source that is not resolvable at declaration time (a
scope-backed resolver resolves only after React fills context) fixes the view as an object view,
and a later root of the other kind fails with an explicit boundary error — read an array-rooted
scoped store through `useCarburetor` in render instead. Views stay live across writes, including
across a whole-data replacement by `setData` or `restore`.

## Passing connected data to children

A `connect()` view is one live, persistent object — exactly what its owner wants, and exactly
wrong for a child gated by shallow props comparison: the reference never changes, so a
`React.memo` child (or a child whose `shouldComponentUpdate` compares props, which includes
every `AntiHookComponent`) bails out and keeps showing whatever it first rendered. Handing the
view — or a branch of it — to such a child is not supported, and it fails silently: the child's
reads happen outside the owner's render attempt, record nothing, and no subscription covers
what the child sees.

Two supported arrangements instead.

**A Carburetor-aware child reads the store itself.** Pass the carburetor and an identity (an
id, a key) as props — this is how `TodoItem` works. The child declares its own `connect()` or
`useCarburetor` and collects its own reads, so it subscribes to exactly what it renders.

**An external child gets a selection snapshot.** `connectSelection(source, select)` is declared
once like `connect`, and what it returns is called in render:

<!-- example:file examples/readme/Core/Connect.tsx#connectSelection -->
```tsx
class TodoList extends AntiHookComponent<ITodoProps> {
    private readonly row = this.connectSelection(
        () => this.props.carburetor,
        (data) => ({title: data.items[this.props.id].title, done: data.items[this.props.id].done})
    );

    render() {
        return <MemoRow todo={this.row()} />;
    }
}
```

`select` reads the same tracked view `connect` hands out, so the owner subscribes to exactly
the paths the selection touches, and what the call returns is detached plain data: a snapshot
the child can hold across renders. The snapshot keeps its identity while the selected content
stays the same, and when it does change only the changed spine is re-copied — so a `React.memo`
row handed one of its members re-renders only if that member's own content changed. A class
instance cannot be copied safely: project the plain fields the child needs instead. The full
detachment rules are in the [API reference](../api-reference.md).

## A parent re-render does not cascade

Precise invalidation governs updates coming from a carburetor. React itself still re-renders
children whenever a parent renders, which would undo the whole point, so `AntiHookComponent`
compares props and state one level deep and skips a re-render that changes neither — the same
bail-out `React.memo` gives function components.

This is safe because a component does not learn about state from its parent: when its own data
changes it re-renders itself, and that path bypasses the comparison. Two consequences worth
knowing: a prop rebuilt on every parent render (an inline object or arrow function) counts as
changed, and a re-render with identical props is skipped entirely, effects included.

## Handlers that survive the gate: `@bind`

The gate above makes handler identity load-bearing. `onPress={() => this.toggle()}` and
`onPress={this.toggle.bind(this)}` build a new function on every render, so the child's props
always compare as changed and the bail-out never happens — the re-render this engine exists to
avoid comes back through the props.

`@bind` binds a method once, when the instance is constructed:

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

The reference is then stable for the component's lifetime, and — unlike an arrow class
property — the method stays on the prototype, so a subclass can still override it and call
`super`. That is why the base class's lifecycle methods are methods and not properties: a
property would shadow them for good.

It is a standard (Stage 3) decorator, so no `experimentalDecorators` and no `reflect-metadata`;
TypeScript 5+, SWC, Babel 7.20+ and esbuild 0.21+ compile it as is. One rough edge worth
knowing: `@typescript-eslint/unbound-method` (and oxlint's `typescript/unbound-method`) cannot
see the decorator, so it reports `this.onToggle` passed as a value. Disable that rule where you
use `@bind`, or silence it per line.

## Effects without hooks

Override `useEffects`, and declare each effect with a name and its dependencies:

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

`useEffect(name, callback, deps)` runs `callback` when `deps` changed since the last run,
compared element by element with `Object.is`. Whatever the callback returns is its cleanup: it
runs before that same effect runs again, and on unmount. Setup and teardown therefore stay
paired per effect — a changed dependency of one effect does not tear down the others.

Effects are keyed by name, not by call order, so a declaration may stand behind a condition:
`if (this.props.open) this.useEffect('socket', …)`. An effect that a `useEffects` pass no longer
declares is cleaned up when that pass returns, and runs again when it is declared again. The same
holds for `useStoreEffect` and `useEvent`.

An empty `deps` array means "once, on mount". `unUseEffects(prevProps)` is still available as a
component-wide hook that runs before every `useEffects` pass and on unmount, for teardown that
is not tied to one effect.

An effect that follows store data does not take it as a dependency: `useEffects` runs after the
commit, where a read is not tracked, so a `getData()` dependency is compared only when something
else re-renders the component. `useStoreEffect(name, store, select, effect)` watches the selection
itself. `effect(value, previous)` runs after mount with the current value and again whenever the
selection changes, with no read in `render`; what it returns is its cleanup. A `computed` in place of
the store and the selector follows several stores at once.

<!-- example:file examples/readme/Core/UseEffects.tsx#storeEffect -->
```tsx
export class Shell extends AntiHookComponent<IShellProps> {
    protected useEffects(): void {
        // Runs after mount with the current theme and again on every change; render never reads it.
        this.useStoreEffect('theme', this.props.settings, selectTheme, applyTheme);
    }

    public render() {
        return null;
    }
}
```

It runs when the store publishes the change, not after a React commit: an effect that needs the DOM
rendered from the same data stays a `useEffect`. Keep `select` and `effect` stable (module functions
or `@bind` methods), since a new function restarts the watch the way a changed dependency would.
