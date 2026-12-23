# Stores: writing, precision, delivery

How a store is written, what wakes its readers, and when.

## Read through the carburetor, write through its methods

`useCarburetor` returns **tracked data**, not the carburetor. Every field you touch during
render is recorded as a path (`value`, `items.a1.title`), and those paths become the
component's subscription.

<!-- example:file examples/readme/Core/TodoStore.ts#read -->
```ts
const {orderIds, activeCount} = this.useCarburetor(todoCarburetor);
```

Data returned from `useCarburetor` is deeply read-only where it is plain data: the compiler
rejects a write, and the proxy throws if you force one past it. Standard native Map/Set mutators
and Date setters are excluded from the TypeScript view, but native objects are not frozen; writes
through JavaScript or unsafe casts remain possible. Writes
belong to the carburetor: hand a module-level mutator and its arguments to `this.update`, which
writes to `this.draft` and publishes in one step (a multi-phase write may use `this.draft` and
`emitUpdate()` by hand):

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

For helpers consuming tracked data, accept `readonly T[]` or `TReadonly<T>` instead of
requiring mutable inputs. The optional rule
[`carburetor/prefer-readonly-array-param`](../rules.md) encourages readonly array parameters.

<!-- example:file examples/readme/App/RoundStore.ts#readonly-array-helper -->
```ts
/** Returns how many round kinds are available.
 *
 * @param kinds - accepted round kinds
 */
export const countKinds = (kinds: readonly string[]): number => kinds.length;
```

The mutator object's `markWrong` property declares `index: number`, so
`this.update(mutators.markWrong, index)` infers the argument type. TypeScript rejects other
argument types.

Group small mutators in one module-level object:

<!-- example:file examples/readme/App/RoundStore.ts#module-mutators -->
```ts
const mutators = {
    /**
     * Locks the round after a winning answer.
     *
     * @param draft - state to change
     */
    lockWin(draft: IRound): void {
        draft.round.locked = true;
    },
    /**
     * Marks an answer wrong at its position.
     *
     * @param draft - state to change
     * @param index - position to mark
     */
    markWrong(draft: IRound, index: number): void {
        draft.round.wrong[index] = 1;
    },
};
```

Methods inside `RoundStore` pass their arguments to these mutators:

<!-- example:file examples/readme/App/RoundStore.ts#store-methods -->
```ts
/** Marks an answer wrong.
 *
 * @param index - position to mark
 */
public markWrong(index: number): void {
    this.update(mutators.markWrong, index);
}

public lockWin(): void {
    this.update(mutators.lockWin);
}

public finishRound(): void {
    transaction(() => {
        this.update(mutators.markWrong, 0);
        this.update(mutators.lockWin);
    });
}
```

## Writing actions

Use `@action` for a synchronous store method that performs multiple draft writes. Nested decorated
actions join the outer publication. Do not return a promise/thenable or await inside an action:
only synchronous writes are included in its publication; asynchronous work should complete before
calling a synchronous action.

<!-- example:file examples/readme/Interop/CounterAction.ts -->
```ts
import {Carburetor, action} from '@react-carburetor/core';

export class Counter extends Carburetor<{value: number}> {
    constructor() { super({value: 0}); }

    /** Increments the counter twice in one published action. */
    @action addTwice(): void {
        this.draft.value++;
        this.draft.value++;
    }
}
```

## Precise invalidation

A render subscribes only to the fields it reads. No selector is needed for `round.kind`;
it does not subscribe to sibling `round.wrong`.

<!-- example:file examples/readme/Computed/ScopedRound.tsx#kind-read -->
```tsx
const store = this.resolve(scopedRoundToken);
const {round} = this.useCarburetor(store);
return <span className="kind">{round.kind}</span>;
```

For a detached slice handed to a memo child, classes use `connectSelection(source, select)`: the
snapshot keeps its identity while the selected content is unchanged. Hooks use
`useCarburetorValue(store, select, isEqual?)` with an optional comparison. A `computed` shares a
derived value across components.

`emitUpdate` compares the written paths against every subscriber's read paths. A write
touches a read when the paths are equal or one is nested in the other:

| read path            | write `items.a1.title` | add or delete `items.a3` | write `orderIds` |
|----------------------|------------------------|--------------------------|------------------|
| `items.a1.title`     | wakes                  | —                        | —                |
| `items` (enumerated) | —                      | wakes                    | —                |
| `orderIds.0`         | —                      | —                        | wakes            |

Two properties keep this honest:

- **Traversal is not a read.** Reaching into `data.items` on the way to `items.a1.title`
  subscribes you to the leaf, not to the whole container. `Object.keys` and `for…in` read the key
  set — woken when a key is added or removed, not by an edit under a key they listed. Value
  enumeration — `Object.values`, `Object.entries`, object spread — also reads every primitive
  value it returns, so it subscribes to those leaf paths too: an edit under an unchanged key set
  still wakes the reader. Probing (`'a1' in items`) subscribes to that key's presence — woken
  when it is added or removed, not by edits inside it. That is also what `items.map(...)` does per index, so a parent laying out rows is
  not re-rendered by an edit inside one. Inherited members (`map`, `Symbol.iterator`) are not
  data and record nothing, so `for…of` and spread track only the elements they visit.
- **Array writes are per index.** `push` wakes readers of `length` and the new index, not the
  existing rows; replacing `items[5]` wakes the readers of `items[5]`; `sort` wakes the indices
  it moved.
- **Writing the same value wakes nobody.** Recomputing a counter that ends up unchanged, or
  re-sorting an already sorted array, invalidates nothing.
- **Replacements are diffed.** Replacing an object or array with another of the same kind —
  through `draft`, `setData`, `restore`, `fromJSON`, or an undo — records only the leaves that
  differ, plus the key set where keys were added or removed; a kind change records the replaced
  path itself, so unrelated subscribers stay asleep. A branch that is the same object on both
  sides is skipped without a look — never mutate what `getData()` returns and hand it back:
  those edits are invisible to the diff. Thresholds and edge cases are in the API reference.

A direct write to `this.data` followed by publication invalidates the whole store only when no
recorded draft paths are available and the draft was not touched (a no-op draft access suppresses
the emission). If draft writes and direct writes are mixed, recorded paths can miss the direct
write; call `markAllChanged()` to deliberately invalidate the whole store. Prefer `update()` or
`setData()` when possible for precise, reliable notifications.

Matching is indexed rather than scanned: read paths and their ancestors are kept in maps, so a
write looks up the subscribers it concerns instead of comparing itself against all of them
(`perf/scenarios/subscribe/match-precision.mjs`, `npm run bench -- --only match-precision`).

## Selection results and ownership

`watch`, `useCarburetorValue`, and `connectSelection` return **borrowed readonly selections**.
Plain object and array projections are detached for comparison and cached internally; mutating
one can corrupt that comparison baseline. TypeScript marks plain fields and tuple/array elements
readonly, but JavaScript callers and unsafe casts are not protected by a runtime mutation guard.

Standard `Map`/`Set` mutators and `Date` setters are excluded from the readonly type surface;
read methods remain available. This is compile-time only: the underlying native values are not
frozen and JavaScript callers or unsafe casts can still mutate them. `watch` and the hook reject
unsupported live class instances; class connection selections retain their existing live-reference
policy and development diagnostics. Readonly typing does not promise runtime isolation.

When an editable projection is needed, copy the plain branch to edit, for example
`const editable = {...selected}` (nested branches too, before editing them).
`store.snapshot()` remains an editable plain-data copy for tooling; native Map/Set/Date values
and class instances still have its existing shared-reference limits. See the
[API reference](../api-reference.md).

Write the fields that change, or `Object.assign(draft.items[id], patch)`: the no-op check skips
fields that already hold the value, so only real changes are recorded. Replacing a whole object
(`draft.items[id] = next`) is precise too — it is diffed against the object it replaces and
records only the fields that differ. Containers built from draft branches are fine to assign back
(`draft.rows = draft.rows.filter(...)` stores raw rows, never proxies), and the array methods
`sort`, `reverse`, `splice`, `shift`, `unshift`, `copyWithin` and `fill` are recorded per changed
index, so reordering 10 000 rows costs milliseconds; a `sort` comparator and a `fill` value see
raw elements, and `splice`/`shift` return raw removed ones (see the
[API reference](../api-reference.md)
for the details).

`update` mutates through `draft` and publishes in one step. Arguments after the mutator are
forwarded to it, so the mutator stays a module-level function free of closures. You can also write to `this.draft`
directly and call `this.emitUpdate()` yourself, but forgetting the second half changes the data
while nobody re-renders — so in development the carburetor reports that mistake rather than
letting it pass silently.

## Transactions

Writes inside `transaction` are delivered as one update per carburetor, however many stores
were touched:

<!-- example:file examples/readme/Core/Transaction.ts#transaction -->
```ts
transaction(() => {
    todoCarburetor.createTodo();
    filterCarburetor.reset();
});
```

A store method can group several updates in one transaction:

<!-- example:file examples/readme/App/RoundStore.ts#finish-round -->
```ts
public finishRound(): void {
    transaction(() => {
        this.update(mutators.markWrong, 0);
        this.update(mutators.lockWin);
    });
}
```

Use a transaction when `watch`, computed subscribers, or other immediate observers must receive
one publication per store. React may already batch component renders, but that does not combine
separate store notifications.

## Scheduling is a policy, not a constant

By default updates are delivered immediately and React does the batching — no latency added
to a click or a keystroke. Throttling is opt-in, per carburetor, for streaming sources where
coalescing actually helps:

<!-- example:file examples/readme/Core/Throttle.ts#presence -->
```ts
// A socket pushing hundreds of messages per second: collapse them into ~25 renders/sec.
export const presenceCarburetor = new PresenceCarburetor(initial, new ComponentUpdateThrottle(40));
```

Cancelling or replacing a subscription id also removes its not-yet-run callback from an
in-progress throttle flush. A callback already running is not interrupted.

## One-off events

<!-- example:file examples/readme/Interop/OneOffEvents.tsx -->
```tsx
import {bind} from '@react-carburetor/core';
import {AntiHookComponent, Carburetor} from '@react-carburetor/core';
import type {ICarburetorEvents} from '@react-carburetor/core';

interface IStatus {online: boolean}
interface IEvents {connected: {at: number}}

/** Sets the status online before its connected event is emitted. */
const setOnline = (draft: IStatus): void => {
    draft.online = true;
};

class StatusCarburetor extends Carburetor<IStatus, IEvents> {
    @bind
    connect(): void {
        this.update(setOnline);
        this.emit('connected', {at: Date.now()});
    }
}

const statusCarburetor = new StatusCarburetor({online: false});

/** Logs one connection event. */
const logConnected = (event: IEvents['connected']): void => {
    console.info('Connected at', event.at);
};

/** Any store emitting `connected` fits, not only StatusCarburetor. */
export const watchConnections = (source: ICarburetorEvents<IEvents>): (() => void) =>
    source.on('connected', logConnected);

export class StatusView extends AntiHookComponent {
    protected useEffects(): void {
        this.useEvent(statusCarburetor, 'connected', this.receiveConnected);
    }

    /** @param event - the connection event payload */
    @bind
    protected receiveConnected(event: IEvents['connected']): void {
        console.info('Connected at', event.at);
    }

    public render() {
        const {online} = this.useCarburetor(statusCarburetor);
        return <button onClick={statusCarburetor.connect}>{online ? 'Online' : 'Connect'}</button>;
    }
}
```

Events notify listeners but do not change state or versions. Call `emit()` after publishing the state
it describes. Outside transactions, delivery occurs synchronously inside `emit()`; within transactions,
delivery waits until the outer transaction closes. A throwing transaction does not roll back state
and still drains captured events. Events have no replay and do not participate in history, persistence,
DevTools, or dehydration. Listener errors are isolated, and `dispose()` cancels pending delivery and
prevents future registrations.

`AntiHookComponent` subscribes from `useEffects()` using `this.useEvent(store, name, handler)`.
Use a stable `@bind` method. One handler may serve several events or stores, one call for each; an event that
`useEffects` stops declaring is unsubscribed.
`useCarburetorEvent(store, name, handler)` is the hooks alternative, with dependencies
`[store, name, handler]`. See the [class example](../../examples/readme/Interop/OneOffEvents.tsx) and
[hooks example](../../examples/readme/Interop/HookOneOffEvents.tsx).

<!-- example:file examples/readme/Interop/HookOneOffEvents.tsx -->
```tsx
// carburetor-disable no-react-hooks-in-components
import {Carburetor} from '@react-carburetor/core';
import {useCarburetorEvent} from '@react-carburetor/core/interop';

interface IEvents {connected: {at: number}}

class StatusCarburetor extends Carburetor<{online: boolean}, IEvents> {}
const statusCarburetor = new StatusCarburetor({online: false});
/** @param event - the connection event payload */
const receiveConnected = (event: IEvents['connected']): void => {
    console.info('Connected at', event.at);
};

export const HookStatus = () => {
    useCarburetorEvent(statusCarburetor, 'connected', receiveConnected);
    return null;
};
```

## Diagnostics

The engine complains about a few kinds of misuse — a write that was never published, a
`transaction` handed an async body, a `connectSelection()` snapshot that hands an opaque live
facade to a child, reported once per selection. Safely copied plain/array views are supported;
project plain fields from opaque live instances. Those complaints are development-only and switchable:

<!-- example:file examples/readme/Core/Diagnostics.ts#diagnostics -->
```ts
diagnostics.setEnabled(false);   // silence them anywhere
diagnostics.isEnabled();
```

They are guarded by a literal `process.env.NODE_ENV` comparison with the message inside the
guard, so a bundler drops the whole block — strings included — from a production build. The
package also ships pre-stripped outputs selected by the `production` condition in `exports`,
for toolchains that do not substitute `NODE_ENV` themselves.

A subscriber, event listener, transaction delivery, deferred computation, throttled updater, computed
subscriber or effect cleanup that throws does not stop the delivery behind it, so the engine isolates
the error instead of rethrowing it. By default that error is reported in development only, as text, and
a production build drops it. `diagnostics.setFailureHandler((error, source) => { ... })` receives the
original error in every build, with `source` naming where it was isolated (`delivery`, `transaction`,
`settlement`, `update`, `computed`, `teardown`, or `persist` for a failed storage write with no `onError`);
forward it to your monitoring. A handler that throws is
ignored, and `setFailureHandler(undefined)` removes it. A cascade that keeps writing stores, or keeps
deferring computations, is cut after 1000 rounds and reported the same way instead of hanging.

`diagnostics.traceUpdates(listener)` observes delivered subscriber callbacks, not React renders.

<!-- example:file examples/readme/Core/Diagnostics.ts#trace -->
```ts
/** Logs which subscriber woke and which written paths it had read. */
const logTrace = (trace: IUpdateTrace): void => {
    console.debug(trace.subscriber, trace.store, trace.paths);
};

const stopTrace = diagnostics.traceUpdates(logTrace);
stopTrace();
```

`diagnostics.setWideReadThreshold(n)` turns on a development warning for a component that reads
more than `n` paths of one store in a render (off by default; for example `100`; `Infinity` turns
it off again). Large read sets often come from enumerating values or spreading an
object; use `computed` for derived work, `connectSelection` for child projections, or row components
that read only their own data.
