import {R} from "@/Carburetor/Store/Diagnostics/Internal/ResourceSymbols";
import {EResourceStatus} from "@/Carburetor/Models/Enums/EResourceStatus";
import {ResourceCache} from "@/Carburetor/Resource/Cache/ResourceCache";
import {persist} from "@/Carburetor/Tooling/persist";
import {TestCache} from '../ResourceCache/Helpers/TestCache';
import {transaction} from "@/Carburetor/Store/Transaction/transaction";
import {storeLifecycle} from "@/Carburetor/Store/Diagnostics/Internal/StoreLifecycle";
import type {ITestClock} from "@/Testing/ITestClock";

const makeLoader = () => {
    const calls: string[] = [];
    const settle: ((value: string) => void)[] = [];

    const load = (id: string): Promise<string> => {
        calls.push(id);

        return new Promise<string>(resolve => settle.push(resolve));
    };

    return {calls, settle, load};
};

const flush = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, 0));
};

/** Loads several keys and settles them all, leaving a populated cache. */
const fill = async (cache: ResourceCache<string, [string]>, loader: ReturnType<typeof makeLoader>, keys: string[]) => {
    for (const key of keys) {
        void cache.load(key);
    }

    loader.settle.forEach((resolve, index) => resolve(`value-${keys[index]}`));

    await flush();
};

describe('ResourceCache forget', () => {
    test('forget drops an entry and its failure', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);

        await fill(cache, loader, ['a', 'b']);

        cache.forget('a');

        expect(cache.getEntry('a').status).toEqual(EResourceStatus.Idle);
        expect(cache.getEntry('a').data).toBeUndefined();
        expect(cache.getFailure('a')).toBeUndefined();
        expect(cache.getEntry('b').data).toEqual('value-b');
    });

    test('forget cancels the request, so a late answer cannot resurrect the entry', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);

        void cache.load('a');
        cache.forget('a');

        loader.settle[0]('too late');
        await flush();

        expect(cache.getEntry('a').status).toEqual(EResourceStatus.Idle);
        expect(cache.getEntry('a').data).toBeUndefined();
    });

    test('clear empties the cache', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);

        await fill(cache, loader, ['a', 'b', 'c']);

        cache.clear();

        expect(Object.keys(cache.getData().entries)).toEqual([]);
    });

    test('forget drops the cached view along with the rest of the entry', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});
        const viewCache = () => (cache as unknown as {[R.viewCache]: Map<string, unknown>})[R.viewCache];

        await fill(cache, loader, ['a', 'b']);
        cache.getEntry('a');
        cache.getEntry('b');

        expect(viewCache().size).toEqual(2);

        cache.forget('a');

        expect(viewCache().has(cache.exposeKeyOf('a'))).toBeFalsy();
        expect(viewCache().has(cache.exposeKeyOf('b'))).toBeTruthy();
    });

    test('clear empties the cached views', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});
        const viewCache = () => (cache as unknown as {[R.viewCache]: Map<string, unknown>})[R.viewCache];

        await fill(cache, loader, ['a', 'b']);
        cache.getEntry('a');
        cache.getEntry('b');

        cache.clear();

        expect(viewCache().size).toEqual(0);
    });

    test('forget keeps entryCount in step with the entries it actually removes', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const entryCount = () => (cache as unknown as {[R.eviction]: {count: number}})[R.eviction].count;

        await fill(cache, loader, ['a', 'b', 'c']);
        expect(entryCount()).toEqual(3);

        cache.forget('a');
        expect(entryCount()).toEqual(2);

        cache.clear();
        expect(entryCount()).toEqual(0);
    });

    test('empty clear is a true no-op', () => {
        const cache = new TestCache<string, string>(() => Promise.resolve('unused'));
        let callbacks = 0;

        const id = cache.subscribe(() => { callbacks++; });
        cache.clear();

        expect(cache.getVersion()).toEqual(0);
        expect(callbacks).toEqual(0);
        cache.unsubscribe(id);
    });

    test('many ready entries publish once with precise per-key paths and patch hooks', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {maxEntries: 200});
        const keys = Array.from({length: 100}, (_, index) => `key-${index}`);

        await fill(cache, loader, keys);

        let wildcard = 0;
        let first = 0;
        let last = 0;
        let missing = 0;
        let patches = 0;

        const ids = [
            cache.subscribe(() => { wildcard++; }),
            cache.subscribe(() => { first++; }, {reads: new Set([cache.exposePathOf(keys[0])])}),
            cache.subscribe(() => { last++; }, {reads: new Set([cache.exposePathOf(keys[99])])}),
            cache.subscribe(() => { missing++; }, {reads: new Set([cache.exposePathOf('missing')])}),
        ];
        const detach = cache.attachPatchListener({patch: () => { patches++; }});
        const baseline = cache.getVersion();

        cache.clear();

        expect(cache.getVersion() - baseline).toEqual(1);
        expect(Object.keys(cache.getData().entries)).toEqual([]);
        expect([wildcard, first, last, missing]).toEqual([1, 1, 1, 0]);
        expect(patches).toBeGreaterThanOrEqual(keys.length);
        detach();
        ids.forEach((id) => cache.unsubscribe(id));
    });

    test.each([false, true])('clear persists once with coalesce=%s', async (coalesce) => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);

        await fill(cache, loader, ['a', 'b', 'c']);

        const values: string[] = [];
        const storage = {
            getItem: (_key: string): string | null => null,
            setItem: (_key: string, value: string): void => { values.push(value); },
            removeItem: (_key: string): void => undefined,
        };
        const dispose = persist(cache, {key: 'entries', storage, coalesce});

        cache.clear();

        if (coalesce) {
            expect(values).toHaveLength(0);
            await Promise.resolve();
        }

        expect(values).toHaveLength(1);
        expect(JSON.parse(values[0])).toEqual({entries: {}});
        dispose();
    });

    test('nested clear and an outer transaction deliver one final state', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);

        await fill(cache, loader, ['a', 'b']);

        const seen: number[] = [];
        const id = cache.subscribe(() => { seen.push(Object.keys(cache.getData().entries).length); });
        const baseline = cache.getVersion();

        transaction(() => {
            cache.clear();
            cache.clear();
            expect(seen).toEqual([]);
            expect(cache.getVersion() - baseline).toEqual(1);
        });

        expect(seen).toEqual([0]);
        cache.unsubscribe(id);
    });

    test('exception after a partial clear publishes the partial state and releases the scope', async () => {
        class ThrowingCache extends ResourceCache<string, [string]> {
            public fail = true;

            public [R.forgetKey](key: string): void {
                if (this.fail && key === this[R.keyOf](['b'])) {
                    throw new Error('stop');
                }

                super[R.forgetKey](key);
            }
        }

        const loader = makeLoader();
        const cache = new ThrowingCache(loader.load);

        await fill(cache, loader, ['a', 'b']);

        let callbacks = 0;
        const id = cache.subscribe(() => { callbacks++; });
        const baseline = cache.getVersion();

        expect(() => cache.clear()).toThrow('stop');
        expect(cache.getVersion() - baseline).toEqual(1);
        expect(callbacks).toEqual(1);
        expect(cache.getEntry('a').status).toEqual(EResourceStatus.Idle);
        expect(cache.getEntry('b').data).toEqual('value-b');

        cache.fail = false;
        cache.clear();

        expect(cache.getVersion() - baseline).toEqual(2);
        expect(callbacks).toEqual(2);
        expect(Object.keys(cache.getData().entries)).toEqual([]);
        cache.unsubscribe(id);
    });
});

const makePendingLoader = () => {
    const pending: Array<{key: string; signal: AbortSignal; resolve: (value: string) => void}> = [];
    const load = (key: string, signal: AbortSignal): Promise<string> => new Promise((resolve) => {
        pending.push({key, signal, resolve});
    });

    return {pending, load};
};

describe('ResourceCache clear', () => {
    test('clear aborts a request whose entry a setData replacement removed', () => {
        const loader = makePendingLoader();
        const cache = new TestCache<string, string>(loader.load);

        void cache.load('a');
        cache.setData({entries: {}});
        cache.clear();

        expect(loader.pending[0].signal.aborted).toBe(true);
    });

    test('clear types as a zero-argument handle', async () => {
        const loader = makePendingLoader();
        const cache = new TestCache<string, string>(loader.load);

        void cache.load('a');
        void cache.load('b');
        loader.pending[0].resolve('ann');
        loader.pending[1].resolve('bob');
        await flush();

        cache.clear();

        expect(Object.keys(cache.getData().entries)).toEqual([]);
        expect(() => cache.clear()).not.toThrow();
    });

    test('a detached clear() still clears every entry', async () => {
        const loader = makePendingLoader();
        const cache = new TestCache<string, string>(loader.load);

        void cache.load('a');
        loader.pending[0].resolve('ann');
        await flush();

        const {clear} = cache;
        clear();

        expect(Object.keys(cache.getData().entries)).toEqual([]);
    });

    test('clear settles an orphaned load promise of a loader that ignores the abort signal', async () => {
        // The loader's promise never settles, even on abort.
        const cache = new TestCache<string, string>(() => new Promise<string>(() => undefined));

        const pending = cache.load('a');
        cache.setData({entries: {}});
        cache.clear();

        // The aborted request resolves (to undefined), so awaiting the load cannot hang.
        await expect(pending).resolves.toBeUndefined();
    });

    test('clear settles a live load of an abort-ignoring loader without a prior setData', async () => {
        // The loader's promise never settles, even on abort, and the entry stays in place.
        const cache = new TestCache<string, string>(() => new Promise<string>(() => undefined));

        const pending = cache.load('a');
        cache.clear();

        // The live request resolves (to undefined): awaiting the load cannot hang.
        await expect(pending).resolves.toBeUndefined();
    });
});

describe('ResourceCache operations interrupted by the caller\'s own code', () => {
    /** A cache whose loader never answers by itself. */
    const makeCache = () => {
        const loader = makePendingLoader();
        const failures: Array<(reason: unknown) => void> = [];
        const cache = new TestCache<string, string>((key, signal) => new Promise<string>((resolve, reject) => {
            failures.push(reject);
            void loader.load(key, signal).then(resolve);
        }));

        return {cache, loader, failures};
    };

    test('clear lets go of a request its own removal started and then cancelled', async () => {
        const {cache, loader} = makeCache();
        const first = cache.load('a');
        let nested: Promise<void> | undefined;

        cache.setAnswer(['b'], 'stored');
        loader.pending[0].signal.addEventListener('abort', () => { nested = cache.refresh('b'); });
        cache.clear();

        expect(loader.pending[1].signal.aborted).toBe(true);
        await expect(nested as Promise<void>).resolves.toBeUndefined();
        await expect(first).resolves.toBeUndefined();
        expect(Object.keys(cache.getData().entries)).toEqual([]);
    });

    test('invalidateWhere stops asking and writes nothing once its condition disposes the cache', () => {
        const {cache} = makeCache();

        cache.setAnswer(['a'], 'one');
        cache.setAnswer(['b'], 'two');
        const before = cache.snapshot();
        let asked = 0;

        expect(() => cache.invalidateWhere(() => {
            asked++;
            cache.dispose();

            return true;
        })).toThrow('store has been disposed');
        expect(asked).toBe(1);
        expect(cache.getData()).toEqual(before);
    });

    test('a disposed cache is not written: invalidation refuses, clean-up does nothing', () => {
        const {cache} = makeCache();

        cache.setAnswer(['a'], 'one');
        const before = cache.snapshot();
        cache.dispose();

        expect(() => cache.invalidate('a')).toThrow('store has been disposed');
        expect(() => cache.invalidateAll()).toThrow('store has been disposed');
        cache.abort('a');
        cache.abortAll();
        cache.forget('a');
        cache.clear();
        expect(cache.getData()).toEqual(before);
    });

    test('an abort listener that disposes during forget leaves the entry as it was', () => {
        const {cache, loader} = makeCache();

        void cache.load('a');
        loader.pending[0].signal.addEventListener('abort', () => cache.dispose());
        cache.forget('a');

        expect(cache.getData().entries[cache.exposeKeyOf('a')].status).toBe(EResourceStatus.Pending);
    });

    test('an error whose text disposes the cache is not published', async () => {
        const {cache, failures} = makeCache();
        const request = cache.load('a');
        const before = cache.snapshot();

        failures[0]({toString: () => {
            cache.dispose();

            return 'offline';
        }});

        await expect(request).resolves.toBeUndefined();
        expect(cache.getData()).toEqual(before);
    });

    test('a clock that disposes the cache while an answer is stamped publishes nothing', async () => {
        const {cache, loader} = makeCache();
        let armed = false;

        storeLifecycle.useClock(cache, {now: (): number => {
            if (armed) cache.dispose();

            return 1;
        }} as unknown as ITestClock);
        const request = cache.load('a');
        const before = cache.snapshot();

        armed = true;
        loader.pending[0].resolve('answer');

        await expect(request).resolves.toBeUndefined();
        expect(cache.getData()).toEqual(before);
    });
});
