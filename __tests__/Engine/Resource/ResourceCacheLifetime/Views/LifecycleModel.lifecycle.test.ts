import {rstest} from '@rstest/core';
import {R} from "@/Carburetor/Store/Diagnostics/Internal/ResourceSymbols";
import {EResourceStatus} from "@/Carburetor/Models/Enums/EResourceStatus";
import {resourceStatusFlags} from '@/Carburetor/Resource/Status/resourceStatusFlags';
import {isCacheSupersededError} from '@/Carburetor/Resource/Cache/Reader/isCacheSupersededError';
import {TestCache} from '../../ResourceCache/Helpers/TestCache';

/*
 * A seeded walk over the operations of the cache, including operations run from inside an abort listener or
 * a subscriber, over writable, deeply frozen and re-read states. The invariants of the request lifecycle hold
 * after every step, every key holds exactly the last answer published for it, and at the end every handle has
 * settled. One group runs the operations whose cancellations the cache settles itself, with loaders that
 * never answer a cancelled request.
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
    /** The key whose abort listener started this call, if one did. */
    during: string | undefined;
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

/** How a state may arrive from outside: as it is, or closed to new fields. */
const CLOSERS: Array<(value: object) => unknown> = [value => value, Object.preventExtensions, Object.seal];

/**
 * Runs one seeded walk and describes the first invariant it broke, if it broke one.
 *
 * @param ignoring - cancelled loaders never answer, and only the operations that settle what they cancel run.
 */
const walk = async (
    seed: number, steps: number, ignoring: boolean
): Promise<{problem: string; history: string} | undefined> => {
    const rng = makeRng(seed);
    const pick = <V>(items: readonly V[]): V => items[Math.floor(rng() * items.length)];
    const calls: ICall[] = [];
    const handles: IHandle[] = [];
    const history: string[] = [];
    /** The last answer published for each key, kept apart from the cache. */
    const expected = new Map<string, string>();
    /** The keys an operation run from a callback may have changed since the current settlement began. */
    const touched = new Set<string>();
    let problem: string | undefined;
    let onAbort: (() => void) | undefined;
    let onPublish: (() => void) | undefined;
    let sequence = 0;
    /** The key whose abort listener is running. */
    let aborting: string | undefined;
    /** The keys answered from inside an abort listener, in order. */
    const answeredByListeners: string[] = [];

    const fail = (message: string): void => { problem ??= message; };
    const react = (reaction: (() => void) | undefined): void => {
        if (!reaction) return;
        try {
            reaction();
        } catch (error: unknown) {
            fail(`an operation inside a callback threw ${String(error)}`);
        }
    };

    const cache = new TestCache<string, string>((key, signal) => new Promise<string>((resolve, reject) => {
        const value = `${key}:load-${++sequence}`;

        calls.push({key, signal, resolve, reject, value, settled: false, during: aborting});
        signal.addEventListener('abort', () => {
            const reaction = onAbort;
            onAbort = undefined;
            const outer = aborting;
            aborting = key;
            try {
                react(reaction);
            } finally {
                aborting = outer;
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

    /** Installs a state from outside, which an abort listener may not do: what it installs is its own. */
    const install = (state: ReturnType<typeof cache.snapshot>): void => {
        if (aborting === undefined) cache.setData(state);
    };
    const reload = (): void => {
        const state = JSON.parse(JSON.stringify(cache.getData())) as ReturnType<typeof cache.snapshot>;
        const close = pick(CLOSERS);

        Object.values(state.entries).forEach(close);
        close(state.entries);
        install(state);
    };
    const answer = (key: string): string => {
        const value = `${key}:set-${++sequence}`;

        expected.set(key, value);
        if (aborting !== undefined) answeredByListeners.push(key);

        return value;
    };

    const dataOf = (key: string): string | undefined => cache.getData().entries[cache.exposeKeyOf(key)]?.data;
    /**
     * Runs a removal of `keys`. What the model keeps of them follows from what ran, not from what the cache
     * holds: a key its own abort listener restarted keeps its answer, any other is gone, with whatever a
     * listener answered for it. Only for `clear` does that last part depend on the order of removal, so there
     * the cache is asked whether the answer is still in place.
     */
    const removing = (keys: readonly string[], remove: () => void): void => {
        const before = keys.map(key => expected.get(key));
        const started = calls.length;
        const answered = answeredByListeners.length;

        keys.forEach(key => expected.delete(key));
        remove();
        keys.forEach((key, index) => {
            const restarted = calls.slice(started).some(
                call => call.key === key && call.during === key && !call.signal.aborted
            );
            const data = before[index];

            if (restarted) {
                if (data !== undefined && !expected.has(key)) expected.set(key, data);
            } else if (answeredByListeners.indexOf(key, answered) !== -1
                && (keys.length === 1 || dataOf(key) === undefined)) {
                expected.delete(key);
            }
        });
    };

    const operation = (): {name: string; apply: () => void} => {
        const key = pick(KEYS);
        /** An operation that may change what is under `keys`, `*` meaning every key. */
        const changing = (name: string, keys: string, apply: () => void) => ({name, apply: (): void => {
            touched.add(keys);
            apply();
        }});
        const load = changing(`load ${key}`, key, () => track(`load ${key}`, cache.load(key)));
        const refresh = changing(`refresh ${key}`, key, () => track(`refresh ${key}`, cache.refresh(key)));
        const settling = [
            load, load, load, refresh, refresh, refresh,
            changing(`suspend ${key}`, key, () => suspend(key)),
            changing(`setAnswer ${key}`, key, () => cache.setAnswer([key], answer(key))),
            changing(`updateAnswer ${key}`, key, () => cache.updateAnswer(
                [key], previous => previous === undefined ? undefined : answer(key)
            )),
            changing(`invalidate ${key}`, key, () => cache.invalidate(key)),
            changing('invalidateAll', '*', () => cache.invalidateAll()),
            changing('invalidateWhere', '*', () => cache.invalidateWhere(() => rng() < 0.5)),
            changing('clear', '*', () => removing(KEYS, () => cache.clear())),
            {name: 'freeze', apply: (): void => install(deepFreeze(cache.snapshot()))},
            {name: 'reload', apply: reload},
        ];
        if (ignoring) return pick(settling);

        return pick([
            ...settling,
            changing(`abort ${key}`, key, () => cache.abort(key)),
            changing('abortAll', '*', () => cache.abortAll()),
            changing(`forget ${key}`, key, () => removing([key], () => cache.forget(key))),
            {name: 'save', apply: (): void => { saved = cache.snapshot(); }},
            changing('restore', '*', () => {
                cache.restore(saved);
                // What a restore installs is its own contract, tested apart: follow it.
                for (const name of KEYS) {
                    const data = dataOf(name);
                    if (data === undefined) expected.delete(name);
                    else expected.set(name, data);
                    // Restored from inside an abort listener, the removal around it may still take it away.
                    if (aborting !== undefined) answeredByListeners.push(name);
                }
            }),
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
                if (expected.has(key)) fail('a published answer vanished with its entry');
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
            if (entry.data !== expected.get(key)) {
                fail('an entry holds an answer other than the last one published for its key');
            }
        }
        const counted = (cache as unknown as {[R.eviction]: {count: number}})[R.eviction].count;
        if (counted !== Object.keys(entries).length) fail('the eviction ledger lost count');
    };

    const settle = async (call: ICall, failing: boolean): Promise<void> => {
        const current = !call.signal.aborted;
        const message = `loader failed ${++sequence}`;

        touched.clear();
        // Set before the outcome arrives: an operation run by its publication answers after it.
        if (current && !failing) expected.set(call.key, call.value);
        call.settled = true;
        if (failing) call.reject(new Error(message));
        else call.resolve(call.value);
        await flush();

        if (current && !touched.has(call.key) && !touched.has('*')) {
            const entry = cache.getData().entries[cache.exposeKeyOf(call.key)];
            const published = failing ? entry?.error === message : entry?.data === call.value;
            if (!published) fail(`the outcome of the current request was not published (failing: ${failing})`);
        }
    };

    const step = async (): Promise<void> => {
        const roll = Math.floor(rng() * 10);
        const open = calls.filter(call => !call.settled && !(ignoring && call.signal.aborted));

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
        const answerable = (call: ICall): boolean => !call.settled && !(ignoring && call.signal.aborted);

        for (let round = 0; round < 10 && problem === undefined; round++) {
            const open = calls.filter(answerable);
            if (round > 0 && open.length === 0) break;
            for (const call of open) await settle(call, false);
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

/** Walks the seeds and returns the first walk that broke each invariant. */
const firstBreaks = async (ignoring: boolean): Promise<string[]> => {
    const broken = new Map<string, string>();

    for (let seed = 1; seed <= 300 && broken.size < 6; seed++) {
        const failure = await walk(seed, 40, ignoring);
        if (failure && !broken.has(failure.problem)) {
            broken.set(failure.problem, `seed ${seed}: ${failure.problem} [after: ${failure.history}]`);
        }
    }

    return [...broken.values()];
};

describe('ResourceCache request lifecycle, walked at random', () => {
    test('keeps its invariants over every operation and settles every handle', async () => {
        expect(await firstBreaks(false)).toEqual([]);
    }, 120000);

    test('settles what it cancels itself when a cancelled loader never answers', async () => {
        expect(await firstBreaks(true)).toEqual([]);
    }, 120000);
});
