import {CarburetorScope, carburetorToken} from '@/Carburetor';

interface IPayload {
    value: string;
}

/** An inspectable owner that records what `fromJSON` received and can refuse a payload. */
const recorder = (log: IPayload[], refuse?: string) => ({
    toJSON: () => ({}),
    snapshot: () => ({}),
    fromJSON: (payload: unknown) => {
        log.push(payload as IPayload);
        if ((payload as IPayload).value === refuse) throw new Error('refused ' + refuse);
    },
});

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

describe('a lazy get that fails leaves the token uncreated', () => {
    /** An owner whose `toJSON` cannot be read until `state.readable` is set: isInspectable() reads it. */
    const unreadable = (state: {readable: boolean}, events: string[]): object => Object.defineProperty({
        fromJSON: () => undefined,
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
        let made = 0;
        const token = carburetorToken(() => {
            made++;

            return unreadable(state, events);
        }, 'cr4/rollback-members');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'payload'}});

        expect(() => scope.get(token)).toThrow('unreadable toJSON');
        expect(scope.has(token)).toBe(false);

        state.readable = true;

        expect(() => scope.get(token)).not.toThrow();
        expect(made).toBe(2);
        expect(scope.has(token)).toBe(true);
    });

    test('the owner left behind by the failed get is still closed with the scope', () => {
        const state = {readable: false};
        const events: string[] = [];
        const token = carburetorToken(() => unreadable(state, events), 'cr4/rollback-owned');
        const scope = new CarburetorScope();

        scope.hydrate({[token.id]: {value: 'payload'}});

        expect(() => scope.get(token)).toThrow('unreadable toJSON');

        scope.dispose();

        expect(events).toEqual(['dispose']);
    });
});
