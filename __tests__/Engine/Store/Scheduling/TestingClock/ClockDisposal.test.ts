import {Carburetor} from '@/Carburetor';
import {storeLifecycle} from '@/Carburetor/Store/Diagnostics/Internal/StoreLifecycle';
import type {ITestClock} from '@/Testing/ITestClock';

describe('a clock whose code disposes the store', () => {
    test('while being attached: the store stays disposed', () => {
        const store = new Carburetor({n: 0});
        const clock = {now: (): number => {
            store.dispose();

            return 100;
        }} as unknown as ITestClock;

        storeLifecycle.useClock(store, clock);

        expect(storeLifecycle.isDisposed(store)).toBe(true);
    });

    test('while a timer is scheduled on it: the timer is cancelled, not filed', () => {
        const store = {};
        const scheduled = new Set<number>();
        const clock = {
            now: (): number => 0,
            setTimeout: (): number => {
                storeLifecycle.dispose(store, []);
                scheduled.add(1);

                return 1;
            },
            clearTimeout: (id: number): void => { scheduled.delete(id); },
        } as unknown as ITestClock;

        storeLifecycle.useClock(store, clock);
        storeLifecycle.after(store, 10, () => undefined);

        expect(scheduled.size).toBe(0);
    });
});
