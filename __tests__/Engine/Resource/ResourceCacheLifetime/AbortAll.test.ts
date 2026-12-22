import {rstest} from '@rstest/core';
import {EResourceStatus} from "@/Carburetor/Models/Enums/EResourceStatus";
import {TestCache} from '../ResourceCache/Helpers/TestCache';
import {persist} from "@/Carburetor/Tooling/persist";

const makeLoader = () => {
    const pending: Array<{key: string; signal: AbortSignal; resolve: (value: string) => void}> = [];
    const load = (key: string, signal: AbortSignal): Promise<string> => new Promise((resolve) => {
        pending.push({key, signal, resolve});
    });

    return {pending, load};
};

describe('ResourceCache abortAll', () => {
    test('pending and refreshing entries publish once with precise paths and persistence', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const ready = cache.load('ready');

        loader.pending[0].resolve('old');
        await ready;

        const refresh = cache.refresh('ready');
        const first = cache.load('a');
        const second = cache.load('b');
        const seen = [0, 0, 0, 0];
        const ids = [
            cache.subscribe(() => { seen[0]++; }),
            cache.subscribe(() => { seen[1]++; }, {reads: new Set([cache.exposePathOf('a')])}),
            cache.subscribe(() => { seen[2]++; }, {reads: new Set([cache.exposePathOf('ready')])}),
            cache.subscribe(() => { seen[3]++; }, {reads: new Set([cache.exposePathOf('missing')])}),
        ];
        const saved: string[] = [];
        const dispose = persist(cache, {key: 'cache', coalesce: false, storage: {
            getItem: () => null,
            setItem: (_key, value) => { saved.push(value); },
            removeItem: () => undefined,
        }});
        const before = cache.getVersion();

        cache.abortAll();

        expect(cache.getVersion() - before).toBe(1);
        expect(seen).toEqual([1, 1, 1, 0]);
        expect(saved).toHaveLength(1);
        expect(cache.getEntry('ready').data).toBe('old');
        expect(cache.getEntry('ready').refreshing).toBe(false);
        expect(cache.getEntry('a').status).toBe(EResourceStatus.Idle);
        expect(cache.getEntry('b').status).toBe(EResourceStatus.Idle);
        expect(Object.keys(cache.getData().entries)).toHaveLength(3);
        expect(loader.pending.slice(1).every(({signal}) => signal.aborted)).toBe(true);

        loader.pending.slice(1).forEach(({resolve}) => resolve('late'));
        await Promise.all([refresh, first, second]);
        dispose();
        ids.forEach((id) => cache.unsubscribe(id));
    });

    test('abort listeners can replace a later snapshot request and keep its answer', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const first = cache.load('a');
        const second = cache.load('b');
        let replacementA: Promise<void> | undefined;
        let replacementB: Promise<void> | undefined;

        loader.pending[0].signal.addEventListener('abort', () => {
            replacementA = cache.load('a');
            cache.abort('b');
            replacementB = cache.load('b');
        });
        const before = cache.getVersion();

        cache.abortAll();

        expect(cache.getVersion() - before).toBe(1);
        expect(loader.pending).toHaveLength(4);
        expect(loader.pending[0].signal.aborted).toBe(true);
        expect(loader.pending[1].signal.aborted).toBe(true);
        expect(loader.pending[2].signal.aborted).toBe(false);
        expect(loader.pending[3].signal.aborted).toBe(false);
        expect(cache.getEntry('a').status).toBe(EResourceStatus.Pending);
        expect(cache.getEntry('b').status).toBe(EResourceStatus.Pending);

        loader.pending.forEach(({resolve}, index) => resolve(`answer-${index}`));
        await Promise.all([first, second, replacementA, replacementB]);
        expect(cache.getEntry('a').data).toBe('answer-2');
        expect(cache.getEntry('b').data).toBe('answer-3');
    });

    test('subscriber reentry after delivery publishes separately', () => {
        const cache = new TestCache<string, string>(() => new Promise(() => undefined));

        void cache.load('a');
        void cache.load('b');

        let callbacks = 0;
        const id = cache.subscribe(() => {
            callbacks++;
            if (callbacks === 1) {
                void cache.load('c');
            }
        });
        const before = cache.getVersion();

        cache.abortAll();

        expect(cache.getVersion() - before).toBe(2);
        expect(callbacks).toBe(2);
        expect(cache.getEntry('a').status).toBe(EResourceStatus.Idle);
        expect(cache.getEntry('c').status).toBe(EResourceStatus.Pending);
        cache.unsubscribe(id);
    });
});

// The write to a locked neighbour publishes a copy of the graph, with the cancelled entry copied into it.
describe.each(['abort', 'abortAll'])('ResourceCache %s over a listener that writes a locked neighbour', method => {
    const cancel = (cache: TestCache<string, string>): void => {
        if (method === 'abort') cache.abort('a');
        else cache.abortAll();
    };

    /** A cache with a locked answer for `b`, which the listener of `a`'s request then replaces. */
    const withLockedNeighbour = () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: Infinity});

        cache.setAnswer(['b'], 'old');

        return {cache, loader};
    };
    const lockNeighbour = (cache: TestCache<string, string>): void => {
        const {entries} = cache.snapshot();

        Object.freeze(entries['"b"']);
        cache.setData({entries});
    };

    test('leaves a first load idle', () => {
        const {cache, loader} = withLockedNeighbour();

        void cache.load('a');
        lockNeighbour(cache);
        loader.pending[0].signal.addEventListener('abort', () => cache.setAnswer(['b'], 'fresh'));
        cancel(cache);

        expect(cache.getEntry('b').data).toBe('fresh');
        expect(cache.getEntry('a')).toMatchObject({status: EResourceStatus.Idle, refreshing: false});
    });

    test('ends a background refresh', async () => {
        const {cache, loader} = withLockedNeighbour();
        const first = cache.load('a');

        loader.pending[0].resolve('answer');
        await first;
        void cache.refresh('a');
        lockNeighbour(cache);
        loader.pending[1].signal.addEventListener('abort', () => cache.setAnswer(['b'], 'fresh'));
        cancel(cache);

        expect(cache.getEntry('b').data).toBe('fresh');
        expect(cache.getEntry('a')).toMatchObject({
            status: EResourceStatus.Success, data: 'answer', refreshing: false,
        });
    });
});

describe('ResourceCache refresh whose predecessor abort listener writes to the cache', () => {
    const settled = (status: EResourceStatus) => ({status, refreshing: false});

    /** A cache whose first request for `a` runs `react` when the refresh cancels it. */
    const refreshOver = (react: (cache: TestCache<string, string>) => void) => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: Infinity});
        const first = cache.load('a');

        loader.pending[0].signal.addEventListener('abort', () => react(cache));

        return {cache, loader, first, second: cache.refresh('a')};
    };

    /** A request superseded before its loader started rejects, and so does the handle that followed it. */
    const expectSuperseded = async (first: Promise<void>, second: Promise<void>): Promise<void> => {
        await expect(second).rejects.toMatchObject({name: 'AbortError'});
        await expect(first).rejects.toMatchObject({name: 'AbortError'});
    };

    test('an answer it sets stays, and no loading status follows it', async () => {
        const {cache, loader, first, second} = refreshOver(target => target.setAnswer(['a'], 'saved'));

        await expectSuperseded(first, second);
        expect(cache.getEntry('a')).toMatchObject({...settled(EResourceStatus.Success), data: 'saved'});
        await cache.load('a');
        expect(loader.pending).toHaveLength(1);
    });

    test('an entry it forgets stays forgotten', async () => {
        const {cache, loader, first, second} = refreshOver(target => target.forget('a'));

        await expectSuperseded(first, second);
        expect(Object.keys(cache.getData().entries)).toEqual([]);
        expect(loader.pending).toHaveLength(1);
    });

    test('a cancellation it asks for leaves the entry idle', async () => {
        const {cache, loader, first, second} = refreshOver(target => target.abort('a'));

        await expectSuperseded(first, second);
        expect(cache.getEntry('a')).toMatchObject(settled(EResourceStatus.Idle));
        expect(loader.pending).toHaveLength(1);
    });

    test('a refresh it starts is the only one that owns the entry', async () => {
        let third: Promise<void> | undefined;
        const {cache, loader, first, second} = refreshOver(target => { third = target.refresh('a'); });

        expect(loader.pending).toHaveLength(2);
        expect(loader.pending[1].signal.aborted).toBe(false);
        loader.pending[1].resolve('third');
        await Promise.all([first, second, third]);
        expect(cache.getEntry('a')).toMatchObject({...settled(EResourceStatus.Success), data: 'third'});
    });

    test('a neighbour it writes survives the copy of a locked state', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: Infinity});

        cache.setAnswer(['b'], 'old');
        const first = cache.load('a');
        const {entries} = cache.snapshot();

        Object.values(entries).forEach(entry => Object.freeze(entry));
        cache.setData({entries: Object.freeze(entries) as typeof entries});
        loader.pending[0].signal.addEventListener('abort', () => cache.setAnswer(['b'], 'fresh'));

        const second = cache.refresh('a');

        expect(cache.getEntry('b').data).toBe('fresh');
        expect(cache.getEntry('a').status).toBe(EResourceStatus.Pending);
        loader.pending[1].resolve('refreshed');
        await Promise.all([first, second]);
        expect(cache.getEntry('a').data).toBe('refreshed');
        expect(cache.getEntry('b').data).toBe('fresh');
    });
});

/** A cache whose next install of a state fails after the state is in place. */
class RefusingCache extends TestCache<string, string> {
    public refuses: boolean = false;

    protected didSetData(): void {
        super.didSetData();

        if (!this.refuses) return;
        this.refuses = false;
        throw new Error('publication refused');
    }
}

// The loader never looks at its signal, so a replaced request settles only if the cache settles it.
describe('ResourceCache handle of a request replaced by a refresh that fails', () => {
    test('a disposal by the abort listener lets it go', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const first = cache.load('a');

        loader.pending[0].signal.addEventListener('abort', () => cache.dispose());
        const second = cache.refresh('a');

        await expect(second).rejects.toThrow('store has been disposed');
        await expect(first).resolves.toBeUndefined();
    });

    test('a refused publication rejects it, and the entry claims no request', async () => {
        const loader = makeLoader();
        const cache = new RefusingCache(loader.load);
        const first = cache.load('a');
        const {entries} = cache.snapshot();

        Object.values(entries).forEach(entry => Object.freeze(entry));
        cache.setData({entries});
        loader.pending[0].signal.addEventListener('abort', () => { cache.refuses = true; });

        expect(() => cache.refresh('a')).toThrow('publication refused');
        await expect(first).rejects.toThrow('publication refused');
        expect(cache.getEntry('a')).toMatchObject({status: EResourceStatus.Idle, refreshing: false});
    });

    test('a state that cannot be copied after the listener ran rejects it', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const first = cache.load('a');
        let installed = false;

        loader.pending[0].signal.addEventListener('abort', () => {
            const {entries} = cache.snapshot();
            const data = {value: 'plain'};

            entries['"b"'] = {...entries['"a"'], data: data as unknown as string};
            Object.freeze(entries['"a"']);
            cache.setData({entries});
            // setData refuses an accessor, so the value becomes one only after it was accepted.
            Object.defineProperty(data, 'value', {get: () => 'computed'});
            installed = true;
        });

        const complaints: string[] = [];
        const silenced = rstest.spyOn(console, 'error').mockImplementation((message: unknown) => {
            complaints.push(String(message));
        });
        try {
            expect(() => cache.refresh('a')).toThrow(/cannot snapshot accessor/);
        } finally {
            silenced.mockRestore();
        }
        // An abort listener's own error is not rethrown to the caller: check that it ran to the end.
        expect(installed).toBe(true);
        // The locked entry cannot be written back to idle either; that second failure is reported apart.
        expect(complaints).toEqual([expect.stringContaining('recovering from a failure failed too')]);
        await expect(first).rejects.toThrow(/cannot snapshot accessor/);
    });
});
