# Derived values

Memoized values with `computed`, and lists built on them.

A computed memoizes a derived value and tracks paths read by its body. A store instance can own a computed field:

<!-- example:file examples/readme/Computed/ScopedRound.tsx#scoped-round-class -->
```tsx
export class RoundViews extends RoundStore {
    public readonly visible = computed((read) => {
        const {round} = read(this);
        return round.wrong.flatMap(unmarkedIndex);
    });
}
```

A token factory creates an independent store and computed for each scope:

<!-- example:file examples/readme/Computed/ScopedRound.tsx#scoped-token -->
```tsx
export const scopedRoundToken = carburetorToken<RoundViews>(
    () => new RoundViews({round: {kind: 'quiz', wrong: [0, 0], locked: false}}),
    'readme/scoped-round'
);
```

A scoped component can resolve the store and subscribe to its computed:

<!-- example:file examples/readme/Computed/ScopedRound.tsx#computed-render -->
```tsx
public render() {
    const store = this.resolve(scopedRoundToken);
    return <span className="visible">{this.useComputed(store.visible).join(',')}</span>;
}
```

`computed` memoizes a derived value and tracks its own dependencies: the paths its body reads.
It is recomputed only when one of them is written, and subscribers are woken only when the
result actually changed.

<!-- example:file examples/readme/Computed/ActiveCount.tsx#activeCount -->
```tsx
const isNotDone = (item: {done: boolean}): boolean => !item.done;

export const activeCount = computed<number>((read) => {
    const {items} = read(todoCarburetor);
    return Object.values(items).filter(isNotDone).length;
});
```

<!-- example:file examples/readme/Computed/ActiveCount.tsx#useComputed -->
```tsx
render() {
    return <span>{this.useComputed(activeCount)}</span>;
}
```

Editing a todo's title invalidates nothing `activeCount` read, so it does not recompute. Toggling
`done` does recompute it, and if the count comes out the same, nothing re-renders. A computed
stops observing its dependencies once its last subscriber leaves.

Computeds compose, as long as you read them through `read` as well:

<!-- example:file examples/readme/Computed/Summary.ts#summary -->
```ts
export const summary = computed<string>((read) => `${read(activeCount)} left`);
```

Calling `activeCount.get()` inside the body instead would register no dependency and leave
`summary` stale — the reader is what records it.

`get()` reads current dependencies even while a transaction or throttle has deferred delivery.

A computed's result is live, not a copy: when it returns store data (`read(store).items`), a
consumer reading deeper fields off it subscribes the computed to those fields too, so an edit
inside the list wakes the computed and, through it, the consumer. Each newly read field is added
to the existing subscription in O(path depth). Return plain values when you only need a count or
a flag — the unchanged-result check then saves the re-render.

A body that has to build a new array or object on every recompute — `filter`, `map`, `slice`, an
object literal — cannot rely on that check: a new reference looks like a change even when its
content is identical. Pass `equals` to judge the result by content instead:

<!-- example:file examples/readme/Computed/VisibleIds.ts#visibleIds -->
```ts
export const visibleIds = computed<string[]>((read) => {
    const {orderIds, items} = read(todoCarburetor);
    return orderIds.filter((id) => !items[id].done);
}, {equals: shallowEqual});
```

`shallowEqual` (also exported) compares an array element-wise, or an object key-by-key, with
`Object.is`, so a recompute that lands on the same ids re-renders nobody. `equals` is consulted
only when the reference actually changed — an in-place mutation of an exotic result (a `Map` or
`Set` the computed hands back live) still announces regardless of `equals`, because `previous`
and `next` would alias the same mutated object and there would be nothing new for `equals` to
compare.

A body takes no arguments, and props are not dependencies. For a value that belongs to an id and is read
in several places, `keyedComputed((read, id: string) => …)` returns one shared computed per id:
`this.useComputed(todoLabel(this.props.id))`. See
[One value per id](../examples/derived.md#one-value-per-id-keyedcomputed).

## Derived lists

A computed feeding a list should return ids or plain values, with each row reading the store
itself — the way the demo's `TodoViews.visibleIds` and `TodoItem` do — rather than receiving the
computed's live elements as props. A computed's result is live, and its elements may keep their
identity across recomputes: a memo row holding a live element as a prop can keep the very same
object after an edit recomputes the computed, so the stale prop still compares equal and the row
never re-renders. That is why returning ids or plain values is the only supported pattern:
reading the store per row lets a title edit wake exactly
the one row that shows it, and adding `{equals}` (above) stops even the parent from re-rendering
when the visible ids themselves do not change. In development, rendering through a computed's
live result without being one of its subscribers — the value having reached a component through
props — is reported once per computed.
