import {rstest} from '@rstest/core';
import {R} from "@/Carburetor/Store/Diagnostics/Internal/ResourceSymbols";
import {EResourceStatus} from "@/Carburetor/Models/Enums/EResourceStatus";
import {resourceStatusFlags} from '@/Carburetor/Resource/Status/resourceStatusFlags';
import {isCacheSupersededError} from '@/Carburetor/Resource/Cache/Reader/isCacheSupersededError';
import {TestCache} from '../../ResourceCache/Helpers/TestCache';

/*
 * A seeded walk over the operations of the cache, including operations run from inside an abort
 * listener or a subscriber, over a writable and a deeply frozen state. The invariants of the request
 * lifecycle hold after every step, and at the end every handle has settled.
 */

const KEYS = ['a', 'b', 'c'];

/** mulberry32: a failure is reproduced from its seed alone. */
const makeRng = (seed: number): (() => number) => {
    let state = seed >>> 0;

    return (): number => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

const flush = (): Promise<void> => new Promise(done => { setImmediate(done); });

/** What a state produced by an immutability library looks like. */
const deepFreeze = <V>(value: V): V => {
    if (value !== null && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }

    return value;
};

/** One loader invocation, answered by the walk. */
interface ICall {
    key: string;
    value: string;
    signal: AbortSignal;
    settled: boolean;
    resolve: (value: string) => void;
    reject: (error: unknown) => void;
}

/** One promise a caller of the cache holds. */
interface IHandle {
    name: string;
    promise: Promise<void>;
    settled: boolean;
    rejection?: {reason: unknown};
}

/** Runs one seeded walk and describes the first invariant it broke, if it broke one. */
const walk = async (seed: number, steps: number): Promise<{problem: string; history: string} | undefined> => {
    const rng = makeRng(seed);
    const pick = <V>(items: readonly V[]): V => items[Math.floor(rng() * items.length)];
    const calls: ICall[] = [];
    const handles: IHandle[] = [];
    const history: string[] = [];
    /** Values a cancelled request was answered with: the cache must never hold one. */
    const forbidden = new Set<string>();
    let problem: string | undefined;
    let onAbort: (() => void) | undefined;
    let onPublish: (() => void) | undefined;
    let reactions = 0;
    let sequence = 0;
    let insideAbort = 0;

    const fail = (message: string): void => { problem ??= message; };
    const react = (reaction: (() => void) | undefined): void => {
        if (!reaction) return;
        reactions++;
        try {
            reaction();
        } catch (error: unknown) {
            fail(`an operation inside a callback threw ${String(error)}`);
        }
    };

    const cache = new TestCache<string, string>((key, signal) => new Promise<string>((resolve, reject) => {
        calls.push({key, signal, resolve, reject, value: `${key}:load-${++sequence}`, settled: false});
        signal.addEventListener('abort', () => {
            const reaction = onAbort;
            onAbort = undefined;
            insideAbort++;
            try {
                react(reaction);
            } finally {
                insideAbort--;
            }
        });
    }), {ttl: Infinity});

    cache.subscribe(() => {
        const reaction = onPublish;
        onPublish = undefined;
        react(reaction);
    });

    let saved = cache.snapshot();

    const track = (name: string, promise: Promise<void>): void => {
        if (handles.some(handle => handle.promise === promise)) return;
        const handle: IHandle = {name, promise, settled: false};
        handles.push(handle);
        void promise.then(
            () => { handle.settled = true; },
            (reason: unknown) => {
                handle.settled = true;
                handle.rejection = {reason};
            }
        );
    };

    const suspend = (key: string): void => {
        try {
            cache.suspend(key);
        } catch (thrown: unknown) {
            if (thrown instanceof Promise) track(`suspend ${key}`, thrown as Promise<void>);
            else if (!(thrown instanceof Error) || !thrown.message.startsWith('loader failed')) throw thrown;
        }
    };

    const operation = (): {name: string; apply: () => void} => {
        const key = pick(KEYS);
        const load = {name: `load ${key}`, apply: (): void => track(`load ${key}`, cache.load(key))};
        const refresh = {name: `refresh ${key}`, apply: (): void => track(`refresh ${key}`, cache.refresh(key))};

        return pick([
            load, load, load, refresh, refresh, refresh,
            {name: `suspend ${key}`, apply: (): void => suspend(key)},
            {name: `setAnswer ${key}`, apply: (): void => cache.setAnswer([key], `${key}:set-${++sequence}`)},
            {name: `abort ${key}`, apply: (): void => cache.abort(key)},
            {name: 'abortAll', apply: (): void => cache.abortAll()},
            {name: `invalidate ${key}`, apply: (): void => cache.invalidate(key)},
            {name: 'invalidateAll', apply: (): void => cache.invalidateAll()},
            {name: `forget ${key}`, apply: (): void => cache.forget(key)},
            {name: 'clear', apply: (): void => cache.clear()},
            {name: 'freeze', apply: (): void => {
                // An abort listener that replaces the whole state owns what it installed, loading claims
                // included: the cache normalizes nothing in it.
                if (insideAbort === 0) cache.setData(deepFreeze(cache.snapshot()));
            }},
            {name: 'save', apply: (): void => { saved = cache.snapshot(); }},
            {name: 'restore', apply: (): void => cache.restore(saved)},
        ]);
    };

    const check = (): void => {
        const {entries} = cache.getData();

        for (const key of KEYS) {
            const id = cache.exposeKeyOf(key);
            const entry = entries[id];
            const requested = cache[R.hasRequest](id);

            if (!entry) {
                if (requested) fail('a request without an entry');
                continue;
            }
            const loading = entry.status === EResourceStatus.Pending || entry.refreshing;
            if (loading !== requested) {
                fail(`status ${entry.status}, refreshing ${entry.refreshing}, request ${requested}`);
            }
            if (entry.refreshing && entry.status !== EResourceStatus.Success) fail('refreshing without an answer');
            const flags = resourceStatusFlags(entry.status);
            if (entry.isIdle !== flags.isIdle || entry.isPending !== flags.isPending
                || entry.isSuccess !== flags.isSuccess || entry.isError !== flags.isError) {
                fail('status flags disagree with the status');
            }
            if (entry.data !== undefined && (!entry.data.startsWith(`${key}:`) || forbidden.has(entry.data))) {
                fail('an entry holds the answer of a cancelled request or of another key');
            }
        }
        const counted = (cache as unknown as {[R.eviction]: {count: number}})[R.eviction].count;
        if (counted !== Object.keys(entries).length) fail('the eviction ledger lost count');
    };

    const settle = async (call: ICall, failing: boolean): Promise<void> => {
        const current = !call.signal.aborted;
        const before = reactions;
        const message = `loader failed ${++sequence}`;

        if (!current) forbidden.add(call.value);
        call.settled = true;
        if (failing) call.reject(new Error(message));
        else call.resolve(call.value);
        await flush();

        if (current && reactions === before) {
            const entry = cache.getData().entries[cache.exposeKeyOf(call.key)];
            const published = failing ? entry?.error === message : entry?.data === call.value;
            if (!published) fail(`the outcome of the current request was not published (failing: ${failing})`);
        }
    };

    const step = async (): Promise<void> => {
        const roll = Math.floor(rng() * 10);
        const open = calls.filter(call => !call.settled);

        if (roll < 3 && open.length > 0) {
            const call = pick(open);
            const failing = roll === 2;
            history.push(`${failing ? 'reject' : 'resolve'} ${call.value}`);
            await settle(call, failing);

            return;
        }
        const next = operation();

        if (roll === 3) {
            history.push(`on abort: ${next.name}`);
            onAbort = next.apply;
        } else if (roll === 4) {
            history.push(`on publish: ${next.name}`);
            onPublish = next.apply;
        } else {
            history.push(next.name);
            next.apply();
        }
    };

    const complaints: string[] = [];
    const silenced = rstest.spyOn(console, 'error').mockImplementation((message: unknown) => {
        complaints.push(String(message));
    });

    try {
        for (let index = 0; index < steps && problem === undefined; index++) {
            try {
                await step();
                await flush();
                check();
            } catch (error: unknown) {
                fail(`an operation threw ${String(error)}`);
            }
            if (complaints.length > 0) fail(`console: ${complaints[0]}`);
        }

        onAbort = undefined;
        onPublish = undefined;
        for (let round = 0; round < 10 && problem === undefined; round++) {
            for (const call of calls.filter(item => !item.settled)) await settle(call, false);
            await flush();
            check();
        }
        for (const handle of handles) {
            if (problem !== undefined) break;
            if (!handle.settled) fail('a handle never settled');
            else if (handle.rejection && !isCacheSupersededError(handle.rejection.reason, cache, handle.promise)) {
                fail(`a handle rejected with ${String(handle.rejection.reason)}`);
            }
        }
    } finally {
        silenced.mockRestore();
    }

    return problem === undefined ? undefined : {problem, history: history.join(' | ')};
};

describe('ResourceCache request lifecycle, walked at random', () => {
    test('keeps its invariants after every step and settles every handle', async () => {
        /** The first walk that broke each invariant. */
        const broken = new Map<string, string>();

        for (let seed = 1; seed <= 400 && broken.size < 6; seed++) {
            const failure = await walk(seed, 40);
            if (failure && !broken.has(failure.problem)) {
                broken.set(failure.problem, `seed ${seed}: ${failure.problem} [after: ${failure.history}]`);
            }
        }

        expect([...broken.values()]).toEqual([]);
    }, 120000);
});
