import {EResourceStatus, ResourceCache} from '@/Carburetor';

interface IUser {
    id: string;
    name: string;
}

interface IPending {
    resolve: (user: IUser) => void;
    reject: (error: unknown) => void;
    signal: AbortSignal;
}

/** A cache whose requests the test settles. */
const makeCache = (options: {ttl?: number; maxEntries?: number} = {}) => {
    const pending: IPending[] = [];
    const cache = new ResourceCache<IUser, [string]>((_id: string, signal: AbortSignal) =>
        new Promise<IUser>((resolve, reject) => { pending.push({resolve, reject, signal}); }), options);

    return {cache, pending};
};

const ann: IUser = {id: 'a', name: 'Ann'};
const bob: IUser = {id: 'a', name: 'Bob'};

describe('ResourceCache.setAnswer', () => {
    test('creates a fresh entry that load() serves without a request', async () => {
        const {cache, pending} = makeCache();

        cache.setAnswer(['a'], ann);

        expect(cache.getEntry('a')).toMatchObject({
            status: EResourceStatus.Success, isSuccess: true, isIdle: false, data: ann, error: undefined,
            stale: false, refreshing: false, invalidated: false, failed: false,
        });
        await cache.load('a');
        expect(cache.suspend('a')).toEqual(ann);
        expect(pending).toHaveLength(0);
    });

    test('replaces an answer in one publication and wakes only the entry it concerns', () => {
        const {cache} = makeCache();
        const seen: Array<string | undefined> = [];
        let otherWakes = 0;

        cache.setAnswer(['a'], ann);
        cache.setAnswer(['b'], {id: 'b', name: 'Other'});
        const stop = cache.watch(data => Object.values(data.entries).map(entry => entry.data?.name).join(),
            next => { seen.push(next); });
        cache.subscribe(() => { otherWakes++; }, {reads: new Set([cache.resolve('b').path])});

        cache.setAnswer(['a'], bob);

        expect(seen).toEqual(['Bob,Other']);
        expect(otherWakes).toEqual(0);
        stop();
    });

    test('cancels a first request, never publishes its Idle, and ignores its late result', async () => {
        const {cache, pending} = makeCache();
        const loading = cache.load('a');
        const statuses: EResourceStatus[] = [];
        const settled = rstest.fn();

        cache.subscribe(() => { statuses.push(cache.getEntry('a').status); });
        void loading.then(settled);
        cache.setAnswer(['a'], ann);

        expect(statuses).toEqual([EResourceStatus.Success]);
        expect(pending[0].signal.aborted).toBe(true);

        // The loader never settles, and the caller waiting for the entry is still released.
        await loading;
        expect(settled).toHaveBeenCalledTimes(1);

        pending[0].resolve(bob);
        await Promise.resolve();
        await Promise.resolve();
        expect(cache.getEntry('a').data).toEqual(ann);
    });

    test('ends a refresh of an existing answer', async () => {
        const {cache, pending} = makeCache();

        cache.setAnswer(['a'], ann);
        const refreshing = cache.refresh('a');
        expect(cache.getEntry('a').refreshing).toBe(true);

        cache.setAnswer(['a'], bob);
        expect(cache.getEntry('a')).toMatchObject({data: bob, refreshing: false, stale: false});
        await refreshing;
        expect(pending[0].signal.aborted).toBe(true);
    });

    test('clears a failure together with its raw rejection, and an invalidation', async () => {
        const {cache, pending} = makeCache();
        const loading = cache.load('a');

        pending[0].reject(new Error('offline'));
        await loading;
        expect(cache.getEntry('a').isError).toBe(true);

        cache.setAnswer(['a'], ann);
        expect(cache.getEntry('a')).toMatchObject({isSuccess: true, isError: false, error: undefined, failed: false});
        expect(cache.getFailure('a')).toBeUndefined();

        cache.invalidate('a');
        expect(cache.getEntry('a').stale).toBe(true);
        cache.setAnswer(['a'], bob);
        expect(cache.getEntry('a')).toMatchObject({stale: false, invalidated: false});
    });

    test('writes over a frozen entry', () => {
        const {cache} = makeCache();

        cache.setAnswer(['a'], ann);
        const {entries} = cache.snapshot();
        for (const entry of Object.values(entries)) Object.freeze(entry);
        cache.setData({entries: Object.freeze(entries) as typeof entries});

        cache.setAnswer(['a'], bob);
        expect(cache.getEntry('a').data).toEqual(bob);
    });

    test('a function builds the answer from the current one', () => {
        const {cache} = makeCache();
        const seen: unknown[] = [];

        cache.setAnswer(['a'], previous => {
            seen.push(previous);

            return ann;
        });
        cache.invalidate('a');
        cache.setAnswer(['a'], previous => {
            seen.push(previous);

            return previous && {...previous, name: 'Anna'};
        });

        expect(seen).toEqual([undefined, ann]);
        expect(cache.getEntry('a')).toMatchObject({data: {id: 'a', name: 'Anna'}, isSuccess: true, stale: false});
    });

    test('a function that returns undefined leaves the entry and its request alone', async () => {
        const {cache, pending} = makeCache();
        let publications = 0;

        cache.setAnswer(['a'], () => undefined);
        expect(Object.keys(cache.getData().entries)).toHaveLength(0);

        const loading = cache.load('a');
        cache.subscribe(() => { publications++; });
        cache.setAnswer(['a'], previous => previous && {...previous, name: 'Anna'});

        expect(publications).toEqual(0);
        expect(pending[0].signal.aborted).toBe(false);
        pending[0].resolve(ann);
        await loading;
        expect(cache.getEntry('a').data).toEqual(ann);
    });

    test('a function replaces one row of a list', () => {
        const cache = new ResourceCache<IUser[], [string]>(() => new Promise<IUser[]>(() => undefined));

        cache.setAnswer(['all'], [ann, {id: 'b', name: 'Ben'}]);
        cache.setAnswer(['all'], list => list?.map(user => user.id === 'b' ? {...user, name: 'Bill'} : user));

        expect(cache.getEntry('all').data?.map(user => user.name)).toEqual(['Ann', 'Bill']);
    });

    test('a function that throws or disposes the cache stores nothing', () => {
        const {cache} = makeCache();

        cache.setAnswer(['a'], ann);
        expect(() => cache.setAnswer(['a'], () => { throw new Error('no answer'); })).toThrow('no answer');
        expect(cache.getEntry('a').data).toEqual(ann);

        expect(() => cache.setAnswer(['a'], () => {
            cache.dispose();

            return bob;
        })).toThrow('store has been disposed');
        expect(cache.getEntry('a').data).toEqual(ann);
    });

    test('counts towards maxEntries', () => {
        const {cache} = makeCache({maxEntries: 2});

        for (const id of ['a', 'b', 'c']) cache.setAnswer([id], {id, name: id});

        expect(Object.keys(cache.getData().entries)).toHaveLength(2);
        expect(cache.getEntry('c').isSuccess).toBe(true);
    });

    test('throws on a disposed cache', () => {
        const {cache} = makeCache();

        cache.dispose();
        expect(() => cache.setAnswer(['a'], ann)).toThrow('store has been disposed');
    });

    test('set from the request\'s own Pending publication, it keeps the loader from running', async () => {
        const {cache, pending} = makeCache();

        cache.subscribe(() => {
            if (cache.getEntry('a').isPending) cache.setAnswer(['a'], ann);
        });
        const failure = await cache.load('a').then(() => undefined, (error: Error) => error.name);

        // The documented answer of a request superseded before its loader started.
        expect(failure).toEqual('AbortError');
        expect(pending).toHaveLength(0);
        expect(cache.getEntry('a')).toMatchObject({isSuccess: true, data: ann});
    });

    test('a refresh started by a reader of the new answer is not cancelled', async () => {
        const {cache, pending} = makeCache();
        const loading = cache.load('a');
        let isStarted = false;
        let refreshing: Promise<void> | undefined;

        cache.subscribe(() => {
            // The refresh publishes too, so the flag goes up before it starts.
            if (isStarted || !cache.getEntry('a').isSuccess) return;
            isStarted = true;
            refreshing = cache.refresh('a');
        });
        cache.setAnswer(['a'], ann);
        await loading;

        expect(pending.map(request => request.signal.aborted)).toEqual([true, false]);
        pending[1].resolve(bob);
        await refreshing;
        expect(cache.getEntry('a').data).toEqual(bob);
    });

    test('throws when the key function disposes the cache, and stores nothing', () => {
        const cache: ResourceCache<IUser, [string]> = new ResourceCache<IUser, [string]>(
            () => Promise.resolve(ann),
            {key: (id: string) => { cache.dispose(); return id; }}
        );

        expect(() => cache.setAnswer(['a'], ann)).toThrow('store has been disposed');
        expect(Object.keys(cache.getData().entries)).toHaveLength(0);
    });
});
