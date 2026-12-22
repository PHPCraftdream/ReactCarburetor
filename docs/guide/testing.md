# Testing your code

Stores without React, clocks and scopes, component tests.

## Testing a store without React

A store is an ordinary class: construct `new RoundStore(...)` or resolve a token with
`new CarburetorScope().get(token)`, call its methods, and assert the results. Store logic
does not need React rendering or jsdom. Timers a store starts with `this.after(ms, task)` are
cancelled by `dispose()`, so a fake clock advanced past a disposed store's deadline runs nothing.

<!-- example:file examples/readme/App/StoreTesting.ts#test-body -->
```ts
export const registerStoreTest = (): void => {
    test('a throttled store can be tested without React', async () => {
        rstest.useFakeTimers();
        const store = new RoundStore(
            {round: {kind: 'quiz', wrong: [0], locked: false}},
            new ComponentUpdateThrottle(40)
        );
        const observed: number[] = [];
        const stopWatch = store.watch(selectFirstWrong, (next) => { observed.push(next); });

        try {
            const delivered = waitForUpdate(store);
            store.markWrong(0);
            expect(store.getData().round.wrong[0]).toBe(1);
            expect(observed).toEqual([]);
            await rstest.advanceTimersByTimeAsync(40);
            await delivered;
            expect(observed).toEqual([1]);
        } finally {
            stopWatch();
            rstest.useRealTimers();
        }
    });

    test('a timer started with after() never fires once the store is disposed', () => {
        rstest.useFakeTimers();
        try {
            const store = new HintStore({hint: false});
            store.arm();
            store.dispose();
            rstest.advanceTimersByTime(10_000);
            expect(store.getData().hint).toBe(false);
        } finally {
            rstest.useRealTimers();
        }
    });
};
```

The repository wrapper calls `registerStoreTest()` and `scopeTest()` to register these examples; see
[RoundStore.test.tsx](../../__tests__/Tooling/examples/readme/RoundStore.test.tsx).

## Component tests with jsdom

Install jsdom and the React testing dependencies (`@testing-library/react` and `react-dom`). Configure the test runner's jsdom environment with React's act environment enabled in runner setup. Import `act` from `@testing-library/react`: it re-exports the right implementation for the installed React (React's own `act` is unavailable at the React 18.0 floor, and `react-dom/test-utils` is deprecated in React 19).

<!-- example:file examples/readme/App/Testing.tsx -->
```tsx
import {act, render, fireEvent} from '@testing-library/react';
import {test, expect} from '@rstest/core';
import {
    Carburetor,
    CarburetorScope,
    CarburetorProvider,
    ScopedAntiHookComponent,
    carburetorToken,
    CarburetorHistory,
    ComponentUpdateThrottle,
    bind,
    persist,
    waitForUpdate,
} from '@react-carburetor/core';
const selectCount = (data: {count: number}) => data.count;

class CounterStore extends Carburetor<{count: number}> {
    increment() { this.draft.count += 1; this.emitUpdate(); }
}
const counterToken = carburetorToken(() => new CounterStore({count: 0}, new ComponentUpdateThrottle(1)), 'readme-test-counter');
class CounterView extends ScopedAntiHookComponent {
    @bind
    private increment(): void {
        this.resolve(counterToken).increment();
    }

    render() {
        const store = this.resolve(counterToken);
        const {count} = this.useCarburetor(store);
        return <button onClick={this.increment}>{count}</button>;
    }
}
test('publishes a counter update', async () => {
    const scope = new CarburetorScope();
    const store = scope.get(counterToken);
    const saved = new Map<string, string>();
    const stopPersist = persist(store, {key: 'counter', storage: {
        getItem: key => saved.get(key) ?? null,
        setItem: (key, value) => { saved.set(key, value); },
        removeItem: key => { saved.delete(key); },
    }});
    const history = new CarburetorHistory(store);
    const observed: number[] = [];
    const stopWatch = store.watch(selectCount, next => { observed.push(next); });
    const mounted = render(<CarburetorProvider scope={scope}><CounterView/></CarburetorProvider>);
    try {
        const delivered = waitForUpdate(store);
        await act(async () => {
            fireEvent.click(mounted.getByRole('button'));
            await delivered;
        });
        expect(mounted.getByRole('button').textContent).toBe('1');
        expect(observed).toEqual([1]);
    } finally {
        mounted.unmount();
        stopWatch();
        stopPersist();
        history.disconnect();
    }
});
```

## Clocks, `flush` and test scopes

Runner fake clocks control scheduled work such as `ComponentUpdateThrottle` and `after()` timers.
Use the runner's clock APIs (for example, `rstest.useFakeTimers()` and
`rstest.advanceTimersByTimeAsync()`); do not wrap or replace the clock APIs.

`createTestClock()` from `@react-carburetor/core/testing` is the alternative that needs no global
fake: stores in a `createTestScope(overrides, {clock})` (or attached with `clock.attach(store)`) run
`after()` on it, and it also drives the freshness of `ResourceCache` entries and `ResourceCarburetor`
answers, so a `ttl` expires when the clock advances past it and not when wall time does. The
`persist` throttle window runs on the same clock; `flush(store)` still forces its write at once.
The clock moves what the store owns. A delivery scheduler such as `UpdateThrottle` is not owned by a
store (one instance can serve many) and keeps global timers: `clock.advance` does not deliver what it
holds back, while `flush(store)` delivers it and writes what `persist` holds at once. The timeout of
`waitForUpdate` guards the test and runs on wall time.

For work that does not involve clocks, import `flush` and `createTestScope` from
`@react-carburetor/core/testing`. `flush(target)` delivers recorded notifications synchronously; it does
not advance `after()` timers or promises. When stores share a scheduler, flushing one drains that
scheduler queue. Active update waves and transactions still determine atomic delivery.
`createTestScope(overrides?)` creates an isolated scope with optional token overrides; dispose it
when the test finishes. Use `using` when the runtime supports `Symbol.dispose`, or `try/finally` to
dispose explicitly as shown below.

<!-- example:file examples/readme/App/StoreTesting.ts#scope-test -->
```ts
export const scopeTest = (): void => {
    const scope = createTestScope([[
        scopeToken,
        new ScopeStore({count: 7})
    ]]);
    try {
        const store = scope.get(scopeToken);
        const observed: number[] = [];
        const stop = store.watch(selectCount, next => { observed.push(next); });
        try {
            store.increment();
            flush(store);
            expect(observed).toEqual([8]);
        } finally {
            stop();
        }
    } finally {
        scope.dispose();
    }
};
```

The [store testing recipe](../examples/testing.md) also exercises runner fake timers for throttled
watch delivery and `after()` cleanup.
