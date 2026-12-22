import {CarburetorHistory} from "@/Carburetor";
import {TestCache} from '../ResourceCache/Helpers/TestCache';
import {TPath, TPathSet} from "@/Carburetor/Models/Paths";
import {ResourceCache} from "@/Carburetor/Resource/Cache/ResourceCache";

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

const readsOf = (...paths: TPath[]): TPathSet => new Set<TPath>(paths);

describe('ResourceCache invalidation', () => {
    test('invalidate marks one entry stale without touching its data', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});

        await fill(cache, loader, ['a', 'b']);

        cache.invalidate('a');

        expect(cache.getEntry('a').stale).toBeTruthy();
        expect(cache.getEntry('a').data).toEqual('value-a');
        // The data is as old as it was; only the verdict changed.
        expect(cache.getEntry('a').updatedAt).toBeDefined();
        expect(cache.getEntry('b').stale).toBeFalsy();
    });

    test('invalidate does not fetch by itself', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});

        await fill(cache, loader, ['a']);
        cache.invalidate('a');

        expect(loader.calls).toEqual(['a']);

        // Asking for it is what fetches, and now it will, because the entry is stale.
        void cache.load('a');

        expect(loader.calls).toEqual(['a', 'a']);
    });

    test('a successful answer clears the invalidation', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});

        await fill(cache, loader, ['a']);
        cache.invalidate('a');

        const request = cache.refresh('a');
        loader.settle[1]('fresh');
        await request;

        expect(cache.getEntry('a').stale).toBeFalsy();
        expect(cache.getEntry('a').data).toEqual('fresh');
    });

    test('invalidateAll marks every entry, which is the move after a write the server took', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});

        await fill(cache, loader, ['a', 'b', 'c']);

        cache.invalidateAll();

        ['a', 'b', 'c'].forEach((key: string) => {
            expect(cache.getEntry(key).stale).toBeTruthy();
            expect(cache.getEntry(key).data).toEqual(`value-${key}`);
        });
    });

    test('invalidating one entry wakes only its readers', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});
        let readerOfA = 0;
        let readerOfB = 0;

        await fill(cache, loader, ['a', 'b']);

        cache.subscribe(() => readerOfA++, {id: 'a', reads: readsOf(`entries.${cache.exposeKeyOf('a')}`)});
        cache.subscribe(() => readerOfB++, {id: 'b', reads: readsOf(`entries.${cache.exposeKeyOf('b')}`)});

        cache.invalidate('a');

        expect(readerOfA).toEqual(1);
        expect(readerOfB).toEqual(0);
    });

    test('CarburetorHistory undo discards a late in-flight answer from before the undo (R3-03)', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load, {ttl: 60_000});
        const history = new CarburetorHistory(cache);

        void cache.load('a');
        loader.settle[0]('Ann');
        await flush();

        void cache.refresh('a');
        expect(cache.getEntry('a').refreshing).toBeTruthy();

        history.undo();

        expect(cache.getEntry('a').data).toEqual('Ann');
        expect(cache.getEntry('a').refreshing).toBeFalsy();

        // The refresh that was in flight when undo() ran belongs to a generation the undo
        // replaced.
        loader.settle[1]('late');
        await flush();

        expect(cache.getEntry('a').data).toEqual('Ann');
    });
});

describe('ResourceCache.invalidateWhere', () => {
    const never = (): Promise<string> => new Promise<string>(() => undefined);

    test('picks entries by their arguments, in one publication', () => {
        const cache = new ResourceCache<string, [string, number]>(never, {ttl: 60_000});
        let publications = 0;

        cache.setAnswer(['list', 1], 'first');
        cache.setAnswer(['list', 2], 'second');
        cache.setAnswer(['user', 1], 'ann');
        cache.subscribe(() => { publications++; });

        cache.invalidateWhere(key => Array.isArray(key) && key[0] === 'list');

        expect(cache.getEntry('list', 1)).toMatchObject({stale: true, invalidated: true, data: 'first'});
        expect(cache.getEntry('list', 2).stale).toBe(true);
        expect(cache.getEntry('user', 1).stale).toBe(false);
        expect(publications).toEqual(1);
    });

    test('gives the key back as it was before escaping', () => {
        const keys: unknown[] = [];
        const collect = (key: unknown): boolean => {
            keys.push(key);

            return false;
        };
        const single = new ResourceCache<string, [string | {id: string}]>(never);
        const none = new ResourceCache<string>(never);
        const custom = new ResourceCache<string, [string, number]>(never, {
            key: (kind: string, page: number) => page === 0 ? page : `${kind}/~${page}.0`,
        });

        single.setAnswer(['a.b~1'], 'x');
        single.setAnswer([{id: 'c'}], 'x');
        none.setAnswer([], 'x');
        custom.setAnswer(['list', 2], 'x');
        custom.setAnswer(['list', 0], 'x');
        single.invalidateWhere(collect);
        none.invalidateWhere(collect);
        custom.invalidateWhere(collect);

        expect(new Set(keys)).toEqual(new Set(['a.b~1', {id: 'c'}, null, 'list/~2.0', 0]));
    });

    test('picks entries by what they hold, and re-arms a failed one', async () => {
        const cache = new ResourceCache<string, [string]>(id => id === 'broken'
            ? Promise.reject(new Error('offline')) : Promise.resolve(`value-${id}`), {ttl: 60_000});

        await Promise.all(['a', 'b', 'broken'].map(id => cache.load(id)));
        expect(cache.getEntry('broken').isError).toBe(true);

        cache.invalidateWhere((_key, entry) => entry.failed || entry.data === 'value-b');

        expect(cache.getEntry('a').stale).toBe(false);
        expect(cache.getEntry('b').stale).toBe(true);
        expect(cache.getData().entries['"broken"']).toMatchObject({failed: false, invalidated: true});
    });

    test('publishes nothing when no entry matches or the condition throws', () => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});
        let publications = 0;

        cache.setAnswer(['a'], 'x');
        cache.setAnswer(['b'], 'y');
        cache.subscribe(() => { publications++; });

        cache.invalidateWhere(() => false);
        expect(() => cache.invalidateWhere(key => {
            if (key === 'b') throw new Error('bad condition');

            return true;
        })).toThrow('bad condition');

        expect(publications).toEqual(0);
        expect(cache.getEntry('a').stale).toBe(false);
    });

    test('an entry the condition removes is left out', () => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});

        cache.setAnswer(['a'], 'x');
        cache.setAnswer(['b'], 'y');
        cache.invalidateWhere(key => {
            if (key === 'b') cache.forget('a');

            return true;
        });

        expect(Object.keys(cache.getData().entries)).toEqual(['"b"']);
        expect(cache.getEntry('b').stale).toBe(true);
    });

    test('an entry the condition replaces after picking it keeps its new answer', () => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});
        let publications = 0;

        cache.setAnswer(['a'], 'old');
        cache.setAnswer(['b'], 'other');
        cache.subscribe(() => { publications++; });

        cache.invalidateWhere((key, entry) => {
            if (key === 'b') cache.setAnswer(['a'], 'fresh');

            return entry.data === 'old';
        });

        expect(cache.getEntry('a')).toMatchObject({data: 'fresh', stale: false});
        expect(cache.getEntry('b').stale).toBe(false);
        // The answer set by the condition, and nothing from the invalidation.
        expect(publications).toEqual(1);
    });

    test('a replaced entry is skipped while the other picked ones are invalidated', () => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});

        cache.setAnswer(['a'], 'x');
        cache.setAnswer(['b'], 'y');
        cache.setAnswer(['c'], 'z');
        cache.invalidateWhere(key => {
            if (key === 'c') {
                cache.forget('a');
                cache.setAnswer(['a'], 'fresh');
            }

            return true;
        });

        expect(cache.getEntry('a').stale).toBe(false);
        expect(cache.getEntry('b').stale).toBe(true);
        expect(cache.getEntry('c').stale).toBe(true);
    });

    test('an entry replaced before it is asked about is judged by its new answer', () => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});

        cache.setAnswer(['a'], 'x');
        cache.setAnswer(['b'], 'old');
        cache.invalidateWhere((key, entry) => {
            if (key === 'a') cache.setAnswer(['b'], 'new');

            return entry.data === 'new';
        });

        expect(cache.getEntry('b').stale).toBe(true);
    });

    test('an entry the condition only marks loading stays picked', () => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});

        cache.setAnswer(['a'], 'x');
        cache.setAnswer(['b'], 'y');
        cache.invalidateWhere(key => {
            if (key === 'b') void cache.refresh('a').catch(() => {});

            return key === 'a';
        });

        expect(cache.getData().entries['"a"']).toMatchObject({refreshing: true, invalidated: true});
        cache.abortAll();
    });

    /** A cache over a frozen graph, which every write replaces with a copy. */
    const lockedCache = (): ResourceCache<string, [string]> => {
        const cache = new ResourceCache<string, [string]>(never, {ttl: 60_000});

        cache.setAnswer(['a'], 'first');
        cache.setAnswer(['b'], 'old');
        cache.setAnswer(['c'], 'third');
        const {entries} = cache.snapshot();
        Object.values(entries).forEach(entry => Object.freeze(entry));
        cache.setData({entries: Object.freeze(entries)});

        return cache;
    };

    test('a locked cache the condition writes to is asked about the current entries', () => {
        const cache = lockedCache();

        cache.invalidateWhere((key, entry) => {
            if (key === 'a') cache.setAnswer(['b'], 'new');

            return entry.data === 'new';
        });

        expect(cache.getEntry('b')).toMatchObject({data: 'new', stale: true});
        expect(cache.getEntry('a').stale).toBe(false);
    });

    test('copying a locked cache does not drop an entry already picked', () => {
        const cache = lockedCache();

        cache.invalidateWhere(key => {
            // Two copies of the graph, one per locked entry written: the picked one has to survive both.
            if (key === 'b') {
                cache.setAnswer(['b'], 'new');
                cache.setAnswer(['c'], 'new');
            }

            return key === 'a';
        });

        expect(cache.getEntry('a')).toMatchObject({data: 'first', stale: true});
    });

    test('an entry replaced in a locked cache is still left alone', () => {
        const cache = lockedCache();

        cache.invalidateWhere(key => {
            if (key === 'b') cache.setAnswer(['a'], 'fresh');

            return key === 'a';
        });

        expect(cache.getEntry('a')).toMatchObject({data: 'fresh', stale: false});
    });

    test('works on entries a snapshot brought, and on a hand-made key', () => {
        const source = new ResourceCache<string, [string, number]>(never, {ttl: 60_000});
        const target = new ResourceCache<string, [string, number]>(never, {ttl: 60_000});

        source.setAnswer(['list', 1], 'first');
        const {entries} = source.snapshot();
        target.setData({entries: {...entries, plain: {...Object.values(entries)[0]}}});

        const keys: unknown[] = [];
        target.invalidateWhere(key => {
            keys.push(key);

            return key === 'plain' || (Array.isArray(key) && key[0] === 'list');
        });

        expect(keys).toEqual([['list', 1], 'plain']);
        expect(Object.values(target.getData().entries).map(entry => entry.invalidated)).toEqual([true, true]);
    });
});
