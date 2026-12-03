import {CarburetorScope, carburetorToken} from '@/Carburetor';

interface IPayload {
    value: string;
}

/** An inspectable owner that records what `fromJSON` received, keeps the last payload and can refuse one. */
const recorder = (log: IPayload[], refuse?: string) => {
    let current: IPayload | undefined;

    return {
        current: (): IPayload | undefined => current,
        toJSON: () => ({}),
        snapshot: () => ({}),
        fromJSON: (payload: unknown) => {
            log.push(payload as IPayload);
            if ((payload as IPayload).value === refuse) throw new Error('refused ' + refuse);
            current = payload as IPayload;
        },
    };
};

describe('eager hydrate after a lazy one', () => {
    test('the eager payload replaces the pending one instead of being applied after it', () => {
        const log: IPayload[] = [];
        const token = carburetorToken(() => recorder(log), 'cr4/eager-over-lazy');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'stale'}});
        scope.hydrate({[token.id]: {value: 'fresh'}}, [token]);

        expect(log).toEqual([{value: 'fresh'}]);
        expect(scope.has(token)).toBe(true);
    });

    test('a stale pending payload that cannot be applied does not block the eager one', () => {
        const log: IPayload[] = [];
        const token = carburetorToken(() => recorder(log, 'stale'), 'cr4/eager-stale-fails');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'stale'}});

        expect(() => scope.hydrate({[token.id]: {value: 'fresh'}}, [token])).not.toThrow();
        expect(log).toEqual([{value: 'fresh'}]);
        expect(scope.has(token)).toBe(true);
    });

    test('pending payloads of the other tokens are kept for their first get', () => {
        const firstLog: IPayload[] = [];
        const secondLog: IPayload[] = [];
        const first = carburetorToken(() => recorder(firstLog), 'cr4/eager-first');
        const second = carburetorToken(() => recorder(secondLog), 'cr4/eager-second');
        const scope = new CarburetorScope();

        scope.hydrate({[first.id]: {value: 'first-stale'}, [second.id]: {value: 'second'}});
        scope.hydrate({[first.id]: {value: 'first'}}, [first]);

        expect(secondLog).toEqual([]);

        scope.get(second);

        expect(firstLog).toEqual([{value: 'first'}]);
        expect(secondLog).toEqual([{value: 'second'}]);
    });

    test('an eager hydrate of an instance created earlier applies its payload once', () => {
        const log: IPayload[] = [];
        const token = carburetorToken(() => recorder(log), 'cr4/eager-created');
        const scope = new CarburetorScope();

        scope.get(token);
        scope.hydrate({[token.id]: {value: 'fresh'}}, [token]);

        expect(log).toEqual([{value: 'fresh'}]);
    });
});

describe('eager hydrate of tokens that depend on each other', () => {
    /**
     * `b` has a stale pending payload that it rejects; the factory of `a` reaches for `b`, so `b`
     * is created before the hydrate loop gets to it when `a` is listed first.
     */
    const hydrateInOrder = (dependentFirst: boolean): void => {
        const suffix = dependentFirst ? 'a-first' : 'b-first';
        const bLog: IPayload[] = [];
        let seenByA: IPayload | undefined;
        const b = carburetorToken(() => recorder(bLog, 'stale'), 'cr4/dep-b-' + suffix);
        const a = carburetorToken((own) => {
            seenByA = own.get(b).current();

            return recorder([]);
        }, 'cr4/dep-a-' + suffix);
        const scope = new CarburetorScope();

        scope.hydrate({[b.id]: {value: 'stale'}});

        expect(() => scope.hydrate(
            {[a.id]: {value: 'a'}, [b.id]: {value: 'fresh'}},
            dependentFirst ? [a, b] : [b, a]
        )).not.toThrow();

        // The factory of `a` saw the new payload of `b`, and `b` restored from it exactly once.
        expect(seenByA).toEqual({value: 'fresh'});
        expect(bLog).toEqual([{value: 'fresh'}]);
        expect(scope.get(b).current()).toEqual({value: 'fresh'});
    };

    test('a token created early by another factory is restored from the new payload', () => {
        hydrateInOrder(true);
    });

    test('the result is the same when the dependency is listed first', () => {
        hydrateInOrder(false);
    });

    test.each([true, false])('an existing dependency is restored before the new factory runs (dependent first: %s)',
        dependentFirst => {
            const suffix = dependentFirst ? 'a-first' : 'b-first';
            const aLog: IPayload[] = [];
            const bLog: IPayload[] = [];
            const scope = new CarburetorScope();
            const b = carburetorToken(() => recorder(bLog), 'cr4/existing-b-' + suffix);
            scope.hydrate({[b.id]: {value: 'stale'}});
            const existingB = scope.get(b);

            let seenByA: IPayload | undefined;
            const a = carburetorToken(own => {
                seenByA = own.get(b).current();

                return recorder(aLog);
            }, 'cr4/new-a-' + suffix);

            scope.hydrate({[a.id]: {value: 'a'}, [b.id]: {value: 'fresh'}}, dependentFirst ? [a, b] : [b, a]);

            expect(seenByA).toEqual({value: 'fresh'});
            expect(scope.get(b)).toBe(existingB);
            expect(bLog).toEqual([{value: 'stale'}, {value: 'fresh'}]);
            expect(aLog).toEqual([{value: 'a'}]);
        });

    test('a throwing payload getter aborts eager hydration without replacing an earlier pending value', () => {
        const log: IPayload[] = [];
        const first = carburetorToken(() => recorder(log), 'cr4/unreadable-first');
        const second = carburetorToken(() => recorder([]), 'cr4/unreadable-second');
        const scope = new CarburetorScope();
        scope.hydrate({[first.id]: {value: 'pending'}});
        let reads = 0;
        const state = {
            [first.id]: {value: 'eager'},
            get [second.id](): unknown {
                reads++;
                throw new Error('unreadable payload');
            },
        };

        expect(() => scope.hydrate(state, [first, second])).toThrow('unreadable payload');
        expect(reads).toBe(1);
        expect(scope.has(first)).toBe(false);
        expect(scope.has(second)).toBe(false);
        expect(scope.get(first).current()).toEqual({value: 'pending'});
        expect(log).toEqual([{value: 'pending'}]);
    });

    test('a token listed twice is restored once', () => {
        const log: IPayload[] = [];
        const token = carburetorToken(() => recorder(log), 'cr4/dep-twice');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'fresh'}}, [token, token]);

        expect(log).toEqual([{value: 'fresh'}]);
    });

    test('a payload staged for a token the failed call did not reach is not left behind', () => {
        const log: IPayload[] = [];
        const first = carburetorToken((): object => { throw new Error('first failed'); }, 'cr4/dep-fail-first');
        const second = carburetorToken(() => recorder(log), 'cr4/dep-fail-second');
        const scope = new CarburetorScope();

        expect(() => scope.hydrate(
            {[first.id]: {value: 'one'}, [second.id]: {value: 'two'}}, [first, second]
        )).toThrow('first failed');

        scope.get(second);

        expect(log).toEqual([]);
    });
});

describe('a lazy get that fails leaves the token uncreated', () => {
    /** An owner whose `toJSON` cannot be read until `state.readable` is set: isInspectable() reads it. */
    const unreadable = (
        state: {readable: boolean}, events: string[], log: IPayload[]
    ): object => Object.defineProperty({
        fromJSON: (payload: unknown) => { log.push(payload as IPayload); },
        snapshot: () => ({}),
        dispose: () => events.push('dispose'),
    }, 'toJSON', {
        get: () => {
            if (!state.readable) throw new Error('unreadable toJSON');

            return () => ({});
        },
    });

    test('an owner whose members cannot be read does not keep the slot, and a later get retries', () => {
        const state = {readable: false};
        const events: string[] = [];
        const log: IPayload[] = [];
        let made = 0;
        const token = carburetorToken(() => {
            made++;

            return unreadable(state, events, log);
        }, 'cr4/rollback-members');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'payload'}});

        expect(() => scope.get(token)).toThrow('unreadable toJSON');
        expect(scope.has(token)).toBe(false);
        expect(log).toEqual([]);

        state.readable = true;

        expect(() => scope.get(token)).not.toThrow();
        expect(made).toBe(2);
        expect(scope.has(token)).toBe(true);
        // The retry restores from the payload the first attempt never got to deliver.
        expect(log).toEqual([{value: 'payload'}]);
    });

    test('the owner left behind by the failed get is still closed with the scope', () => {
        const state = {readable: false};
        const events: string[] = [];
        const token = carburetorToken(() => unreadable(state, events, []), 'cr4/rollback-owned');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'payload'}});

        expect(() => scope.get(token)).toThrow('unreadable toJSON');

        scope.dispose();

        expect(events).toEqual(['dispose']);
    });
});
