import {EResourceStatus} from '@/Carburetor/Models/Enums/EResourceStatus';
import {ResourceCarburetor} from '@/Carburetor/Resource/ResourceCarburetor';
import {storeLifecycle} from '@/Carburetor/Store/Diagnostics/Internal/StoreLifecycle';
import type {ITestClock} from '@/Testing/ITestClock';
import {TestCache} from '../../../Resource/ResourceCache/Helpers/TestCache';

const makeLoader = () => {
    const pending: Array<{resolve: (value: string) => void; reject: (error: unknown) => void}> = [];
    const load = (_key: string, _signal: AbortSignal): Promise<string> => new Promise((resolve, reject) => {
        pending.push({resolve, reject});
    });

    return {pending, load};
};

/** A clock of the caller's that can be told to fail, counting how often it was read. */
const attachClock = (store: object) => {
    const clock = {armed: false, reads: 0, now: (): number => {
        clock.reads++;
        if (clock.armed) throw new Error('clock failed');

        return 100;
    }};

    storeLifecycle.useClock(store, clock as unknown as ITestClock);

    return clock;
};

describe('a clock that throws while a cache answer is stamped', () => {
    test('fails the request: nothing stays loading and the next load asks again', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const clock = attachClock(cache);
        const first = cache.load('a');

        clock.armed = true;
        loader.pending[0].resolve('answer');
        await expect(first).rejects.toThrow('clock failed');
        clock.armed = false;

        expect(cache.getData().entries['"a"']).toMatchObject({status: EResourceStatus.Error, error: 'clock failed'});

        const second = cache.load('a');

        expect(loader.pending).toHaveLength(2);
        loader.pending[1].resolve('again');
        await second;
        expect(cache.getEntry('a')).toMatchObject({status: EResourceStatus.Success, data: 'again'});
    });

    test('keeps the previous answer of a refresh, no longer refreshing', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const clock = attachClock(cache);
        const ready = cache.load('a');

        loader.pending[0].resolve('old');
        await ready;

        const refresh = cache.refresh('a');

        clock.armed = true;
        loader.pending[1].resolve('new');
        await expect(refresh).rejects.toThrow('clock failed');
        clock.armed = false;

        expect(cache.getData().entries['"a"']).toMatchObject({
            status: EResourceStatus.Success, data: 'old', refreshing: false, error: 'clock failed',
        });

        void cache.refresh('a');
        expect(loader.pending).toHaveLength(3);
    });

    test('a superseded answer does not read the clock at all', async () => {
        const loader = makeLoader();
        const cache = new TestCache<string, string>(loader.load);
        const clock = attachClock(cache);
        const first = cache.load('a');

        cache.abort('a');
        const reads = clock.reads;

        loader.pending[0].resolve('late');
        await first;
        expect(clock.reads).toBe(reads);
    });
});

describe('a clock that throws while a single resource settles', () => {
    test('on an answer: the request fails and the next load asks again', async () => {
        const loader = makeLoader();
        const resource = new ResourceCarburetor<string, [string]>(loader.load);
        const clock = attachClock(resource);
        const first = resource.load('a');

        clock.armed = true;
        loader.pending[0].resolve('answer');
        await expect(first).rejects.toThrow('clock failed');
        clock.armed = false;

        expect(resource.getData()).toMatchObject({status: EResourceStatus.Error, error: 'clock failed'});

        void resource.load('a');
        expect(loader.pending).toHaveLength(2);
    });

    test('on a loader failure: that failure is published and kept', async () => {
        const loader = makeLoader();
        const resource = new ResourceCarburetor<string, [string]>(loader.load);
        const clock = attachClock(resource);
        const first = resource.load('a');
        const offline = new Error('offline');

        clock.armed = true;
        loader.pending[0].reject(offline);
        await expect(first).rejects.toThrow('clock failed');
        clock.armed = false;

        expect(resource.getData()).toMatchObject({status: EResourceStatus.Error, error: 'offline'});
        expect(resource.getLastError()).toBe(offline);

        void resource.load('a');
        expect(loader.pending).toHaveLength(2);
    });
});
