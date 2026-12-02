import {storeLifecycle} from '@/Carburetor/Store/Diagnostics/Internal/StoreLifecycle';
import type {ITestClock} from '@/Testing/ITestClock';

describe('storeLifecycle.onDispose', () => {
    test('finalizers run once, first, before the signal aborts and the steps run', () => {
        const store = {};
        const seen: string[] = [];
        const signal = storeLifecycle.signal(store);
        signal.addEventListener('abort', () => seen.push('abort'));
        storeLifecycle.after(store, 10, () => seen.push('timer'));
        storeLifecycle.onDispose(store, () => {
            seen.push(`finalizer disposed=${storeLifecycle.isDisposed(store)} aborted=${signal.aborted}`);
        });

        storeLifecycle.dispose(store, [() => seen.push('step')]);
        storeLifecycle.dispose(store, [() => seen.push('again')]);
        expect(seen).toEqual(['finalizer disposed=true aborted=false', 'abort', 'step']);
    });

    test('an unregistered finalizer does not run', () => {
        const store = {};
        const seen: string[] = [];
        const release = storeLifecycle.onDispose(store, () => seen.push('released'));
        storeLifecycle.onDispose(store, () => seen.push('kept'));

        release();
        storeLifecycle.dispose(store, []);
        expect(seen).toEqual(['kept']);
    });

    test('a disposed store never runs a finalizer registered afterwards', () => {
        const store = {};
        const seen: string[] = [];
        storeLifecycle.dispose(store, []);

        const release = storeLifecycle.onDispose(store, () => seen.push('late'));
        release();
        storeLifecycle.dispose(store, []);
        expect(seen).toEqual([]);
    });

    test('a throwing finalizer is rethrown after every other finalizer and step ran', () => {
        const store = {};
        const seen: string[] = [];
        storeLifecycle.onDispose(store, () => { throw new Error('first'); });
        storeLifecycle.onDispose(store, () => seen.push('second'));

        expect(() => storeLifecycle.dispose(store, [() => seen.push('step')])).toThrow('first');
        expect(seen).toEqual(['second', 'step']);
    });

    test('a clock that cannot cancel one timer does not stop the rest of the disposal', () => {
        const store = {};
        const seen: string[] = [];
        const cancelled: number[] = [];
        let ids = 0;
        const clock = {
            now: (): number => 0,
            setTimeout: (): number => ++ids,
            clearTimeout: (id: number): void => {
                cancelled.push(id);
                if (id === 1) throw new Error('clock failed');
            },
        } as unknown as ITestClock;

        storeLifecycle.useClock(store, clock);
        storeLifecycle.after(store, 10, () => seen.push('first timer'));
        storeLifecycle.after(store, 20, () => seen.push('second timer'));

        expect(() => storeLifecycle.dispose(store, [() => seen.push('step')])).toThrow('clock failed');
        // The second timer was still cancelled and the cleanup steps (didDispose among them) still ran.
        expect(cancelled).toEqual([1, 2]);
        expect(seen).toEqual(['step']);
        expect(storeLifecycle.isDisposed(store)).toBe(true);
    });

    test('the first failure wins when a finalizer and a timer cancellation both fail', () => {
        const store = {};
        const clock = {
            now: (): number => 0,
            setTimeout: (): number => 1,
            clearTimeout: (): void => { throw new Error('clock failed'); },
        } as unknown as ITestClock;

        storeLifecycle.useClock(store, clock);
        storeLifecycle.after(store, 10, () => undefined);
        storeLifecycle.onDispose(store, () => { throw new Error('finalizer failed'); });

        expect(() => storeLifecycle.dispose(store, [])).toThrow('finalizer failed');
    });
});
