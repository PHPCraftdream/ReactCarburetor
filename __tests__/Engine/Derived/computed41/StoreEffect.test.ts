import {Carburetor, computed, diagnostics, storeEffect} from '@/Carburetor';
import * as Engine from '@/Engine';
import {S} from '@/Carburetor/Store/Diagnostics/Internal/StoreIdentity';

interface ICounter {count: number; label: string}

const setCount = (draft: ICounter, count: number): void => { draft.count = count; };
const setLabel = (draft: ICounter, label: string): void => { draft.label = label; };
const selectCount = (data: ICounter): number => data.count;

class Counter extends Carburetor<ICounter> {
    public set(count: number): void { this.update(setCount, count); }
    public rename(label: string): void { this.update(setLabel, label); }
    public subscriberCount(): number { return Object.keys(this[S.subscribers]).length; }
}

describe('storeEffect', () => {
    test('runs now and after each change of the selection, cleaning up the run before', () => {
        const store = new Counter({count: 1, label: 'a'});
        const seen: string[] = [];
        const stop = storeEffect(store, selectCount, (count, previous) => {
            seen.push(`run ${count} after ${String(previous)}`);
            return (): void => { seen.push(`clean ${count}`); };
        });

        store.rename('b');
        store.set(2);
        stop();
        store.set(3);

        expect(seen).toEqual(['run 1 after undefined', 'clean 1', 'run 2 after 1', 'clean 2']);
    });

    test('follows a computed over several stores', () => {
        const left = new Counter({count: 1, label: 'l'});
        const right = new Counter({count: 2, label: 'r'});
        const sum = computed<number>((read) => read(left).count + read(right).count);
        const seen: number[] = [];
        const stop = storeEffect(sum, (value) => { seen.push(value); });

        left.set(5);
        right.rename('x');
        right.set(4);
        stop();
        left.set(0);

        expect(seen).toEqual([3, 7, 9]);
    });

    test('a change the effect itself causes is followed', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: number[] = [];
        const stop = storeEffect(store, selectCount, (count) => {
            seen.push(count);
            if (count < 2) store.set(count + 1);
        });

        expect(seen).toEqual([0, 1, 2]);
        stop();
    });

    test('a disposer called twice runs the last cleanup once', () => {
        const store = new Counter({count: 0, label: 'a'});
        let cleaned = 0;
        const stop = storeEffect(store, selectCount, () => (): void => { cleaned++; });

        stop();
        stop();
        expect(cleaned).toBe(1);
    });

    test('a first run that throws releases the watch before the error leaves', () => {
        const store = new Counter({count: 0, label: 'a'});
        const failure = new Error('effect failed');

        expect(() => storeEffect(store, selectCount, () => { throw failure; })).toThrow(failure);
        expect(store.subscriberCount()).toBe(0);
    });

    test('a first-run error disposes cleanup left by a queued run without replacing the error', () => {
        const store = new Counter({count: 0, label: 'a'});
        const failure = new Error('first run failed');
        const teardown = new Error('queued cleanup failed');
        const seen: string[] = [];
        const reported: Array<[unknown, string]> = [];
        diagnostics.setFailureHandler((error, source) => { reported.push([error, source]); });
        try {
            expect(() => storeEffect(store, selectCount, (count) => {
                seen.push(`run ${count}`);
                if (count === 0) {
                    store.set(1);
                    throw failure;
                }

                return (): void => {
                    seen.push(`clean ${count} with ${store.subscriberCount()} subscribers`);
                    throw teardown;
                };
            })).toThrow(failure);

            store.set(2);
        } finally {
            diagnostics.setFailureHandler(undefined);
        }

        expect(seen).toEqual(['run 0', 'run 1', 'clean 1 with 0 subscribers']);
        expect(reported).toEqual([[teardown, 'teardown']]);
    });

    test('a later run that throws is isolated and the next change runs again', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: number[] = [];
        const original = console.error;
        console.error = (): void => undefined;
        try {
            const stop = storeEffect(store, selectCount, (count) => {
                seen.push(count);
                if (count === 1) throw new Error('one');
            });

            store.set(1);
            store.set(2);
            stop();
        } finally {
            console.error = original;
        }

        expect(seen).toEqual([0, 1, 2]);
        expect(store.subscriberCount()).toBe(0);
    });

    test('a cleanup that throws still lets the next run happen, and its error is reported', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: number[] = [];
        const reported: unknown[] = [];
        const original = console.error;
        console.error = (): void => undefined;
        diagnostics.setFailureHandler((error) => { reported.push(error); });
        try {
            const stop = storeEffect(store, selectCount, (count) => {
                seen.push(count);
                return (): void => {
                    if (count === 0) throw new Error('cleanup of 0');
                };
            });

            store.set(1);
            store.set(2);
            stop();
        } finally {
            console.error = original;
            diagnostics.setFailureHandler(undefined);
        }

        // The run for 1 happened although the cleanup of 0 threw before it.
        expect(seen).toEqual([0, 1, 2]);
        expect(reported.some((entry) => entry instanceof Error && entry.message === 'cleanup of 0')).toBe(true);
        expect(store.subscriberCount()).toBe(0);
    });

    test('when both the cleanup and the run throw, the cleanup error is the one reported', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: number[] = [];
        const reported: unknown[] = [];
        const original = console.error;
        console.error = (): void => undefined;
        diagnostics.setFailureHandler((error) => { reported.push(error); });
        try {
            const stop = storeEffect(store, selectCount, (count) => {
                seen.push(count);
                if (count === 1) throw new Error('run of 1');
                return (): void => {
                    if (count === 0) throw new Error('cleanup of 0');
                };
            });

            store.set(1);
            store.set(2);
            stop();
        } finally {
            console.error = original;
            diagnostics.setFailureHandler(undefined);
        }

        const messages = reported.map((entry) => (entry instanceof Error ? entry.message : String(entry)));
        expect(seen).toEqual([0, 1, 2]);
        expect(messages).toContain('cleanup of 0');
        expect(messages).not.toContain('run of 1');
        expect(store.subscriberCount()).toBe(0);
    });

    test('a change the first run causes waits for that run to return: run, clean, run, clean', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: string[] = [];
        const stop = storeEffect(store, selectCount, (count) => {
            seen.push(`run ${count}`);
            if (count === 0) store.set(1);

            return (): void => { seen.push(`clean ${count}`); };
        });

        // The cleanup of the run for 1 is the last one: it must not be overwritten by the first run's.
        expect(seen).toEqual(['run 0', 'clean 0', 'run 1']);

        stop();

        expect(seen).toEqual(['run 0', 'clean 0', 'run 1', 'clean 1']);
    });

    test('every run in a chain of changes follows the cleanup of the one before', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: string[] = [];
        const stop = storeEffect(store, selectCount, (count) => {
            seen.push(`run ${count}`);
            if (count < 3) store.set(count + 1);

            return (): void => { seen.push(`clean ${count}`); };
        });

        stop();

        expect(seen).toEqual([
            'run 0', 'clean 0', 'run 1', 'clean 1', 'run 2', 'clean 2', 'run 3', 'clean 3',
        ]);
    });

    test('a change a later run causes also waits for its cleanup', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: string[] = [];
        const stop = storeEffect(store, selectCount, (count) => {
            seen.push(`run ${count}`);
            if (count === 1) store.set(2);

            return (): void => { seen.push(`clean ${count}`); };
        });

        store.set(1);
        stop();

        expect(seen).toEqual(['run 0', 'clean 0', 'run 1', 'clean 1', 'run 2', 'clean 2']);
    });

    test('stopping inside an effect discards queued runs and cleans up its return once', () => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: string[] = [];
        const stop: () => void = storeEffect(store, selectCount, (count) => {
            seen.push(`run ${count}`);
            if (count === 1) {
                store.set(2);
                stop();
                seen.push('stop returned');
            }

            return (): void => { seen.push(`clean ${count} (subscriptions: ${store.subscriberCount()})`); };
        });

        store.set(1);

        const expected = ['run 0', 'clean 0 (subscriptions: 1)', 'run 1', 'stop returned',
            'clean 1 (subscriptions: 0)'];
        expect(seen).toEqual(expected);

        stop();
        store.set(3);
        expect(seen).toEqual(expected);
    });

    test('a chained run that throws is reported and does not reach the caller', () => {
        const store = new Counter({count: 0, label: 'a'});
        const reported: unknown[] = [];
        const original = console.error;
        console.error = (): void => undefined;
        diagnostics.setFailureHandler((error) => { reported.push(error); });
        try {
            const handle: {stop?: () => void} = {};

            expect(() => {
                handle.stop = storeEffect(store, selectCount, (count) => {
                    if (count === 0) store.set(1);
                    if (count === 1) throw new Error('chained run');
                });
            }).not.toThrow();
            handle.stop?.();
        } finally {
            console.error = original;
            diagnostics.setFailureHandler(undefined);
        }

        expect(reported.some((entry) => entry instanceof Error && entry.message === 'chained run')).toBe(true);
        expect(store.subscriberCount()).toBe(0);
    });

    test('an effect that keeps changing its own store is cut off and reported, not run forever', () => {
        const store = new Counter({count: 0, label: 'a'});
        const reported: unknown[] = [];
        let runs = 0;
        const original = console.error;
        console.error = (): void => undefined;
        diagnostics.setFailureHandler((error) => { reported.push(error); });
        try {
            const stop = storeEffect(store, selectCount, (count) => {
                runs++;
                if (count < 1005) store.set(count + 1);
            });

            stop();
        } finally {
            console.error = original;
            diagnostics.setFailureHandler(undefined);
        }

        expect(runs).toBe(1001);
        expect(reported).toEqual([expect.objectContaining({message: expect.stringContaining('keeps changing')})]);
    });

    test.each([1000, 1005])('a burst of %i changes drains the first 1000 in order', (writes) => {
        const store = new Counter({count: 0, label: 'a'});
        const seen: Array<[number, number | undefined]> = [];
        const reportedAt: number[] = [];
        const original = console.error;
        console.error = (): void => undefined;
        diagnostics.setFailureHandler(() => { reportedAt.push(seen.length); });
        try {
            const stop = storeEffect(store, selectCount, (count, previous) => {
                seen.push([count, previous]);
                if (count === 0) {
                    for (let next = 1; next <= writes; next++) store.set(next);
                }
            });

            store.set(writes + 1);
            stop();
        } finally {
            console.error = original;
            diagnostics.setFailureHandler(undefined);
        }

        expect(seen).toEqual([
            [0, undefined],
            ...Array.from({length: 1000}, (_, index) => [index + 1, index]),
            [writes + 1, writes],
        ]);
        expect(reportedAt).toEqual(writes > 1000 ? [1001] : []);
    });

    test('the selector runs once when the effect connects', () => {
        const store = new Counter({count: 3, label: 'a'});
        let selections = 0;
        const stop = storeEffect(store, (data) => {
            selections++;

            return data.count;
        }, () => undefined);

        expect(selections).toBe(1);

        stop();
    });

    test('the value of the first run is the one the next run names as previous', () => {
        const store = new Counter({count: 1, label: 'a'});
        const values: Array<Readonly<{count: number}>> = [];
        const previous: unknown[] = [];
        const stop = storeEffect(store, (data) => ({count: data.count}), (value, before) => {
            values.push(value);
            previous.push(before);
        });

        store.set(2);
        stop();

        expect(values.map((value) => value.count)).toEqual([1, 2]);
        expect(previous[1]).toBe(values[0]);
    });

    test('a store without an engine watch still gets its first run from its own selection', () => {
        const stand = {
            getData: () => ({count: 7, label: 'x'}),
            watch: () => (): void => undefined,
        } as unknown as Counter;
        const seen: number[] = [];

        storeEffect(stand, selectCount, (count) => { seen.push(count); });

        expect(seen).toEqual([7]);
    });

    test('is the same function in the engine entry', () => {
        expect(Engine.storeEffect).toBe(storeEffect);
    });
});
