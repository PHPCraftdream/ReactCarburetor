import {Carburetor, computed, diagnostics, persist} from '@/Carburetor';
import {describeFailure} from '@/Carburetor/Store/Diagnostics/Failures/describeFailure';
import {reportIsolated} from '@/Carburetor/Store/Diagnostics/Failures/reportIsolated';

class Store extends Carburetor<{value: number}, {ping: number}> {
    public set(value: number): void { this.setData({value}); }
    public ping(value: number): void { this.emit('ping', value); }
}

/** An error whose own message cannot be read. */
const hostileError = (): Error => Object.defineProperty(new Error('hidden'), 'message', {
    get: () => { throw new Error('no message'); },
});

const revoked = (): object => {
    const {proxy, revoke} = Proxy.revocable({}, {});

    revoke();

    return proxy;
};

/** Collects what is reported while `run` works; a broken console throws after it took the text. */
const collect = (run: () => void, isConsoleBroken = false): {reports: string[]; failures: unknown[]} => {
    const reports: string[] = [];
    const failures: unknown[] = [];
    const original = console.error;

    console.error = (message: string): void => {
        reports.push(message);
        if (isConsoleBroken) throw new Error('console is broken');
    };
    diagnostics.setFailureHandler(error => { failures.push(error); });

    try {
        run();
    } finally {
        diagnostics.setFailureHandler(undefined);
        console.error = original;
    }

    return {reports, failures};
};

describe('describeFailure', () => {
    // Factories: a test runner that prints its table must not meet these values itself.
    test.each<[string, () => unknown, string]>([
        ['an error', () => new Error('boom'), 'boom'],
        ['a string', () => 'text', 'text'],
        ['undefined', () => undefined, 'undefined'],
        ['a symbol', () => Symbol('s'), 'Symbol(s)'],
        ['an object with toString', () => ({toString: () => 'odd'}), 'odd'],
        ['an error with a message that is no string', () => Object.assign(new Error(''), {message: 7}), '7'],
        ['a null-prototype object', () => Object.create(null), '[object Object]'],
        ['an object whose toString throws', () => ({toString: () => { throw new Error('no'); }}), '[object Object]'],
        ['an object whose toPrimitive throws',
            () => ({[Symbol.toPrimitive]: () => { throw new Error('no'); }}), '[object Object]'],
        ['an error whose message throws', hostileError, '[object Error]'],
        ['a revoked proxy', revoked, 'a value that cannot be printed'],
    ])('describes %s', (_name, make, text) => {
        expect(describeFailure(make())).toBe(text);
    });
});

describe('a failure that cannot be reported', () => {
    test('reportIsolated outlives a console that throws', () => {
        expect(collect(() => reportIsolated('text'), true).reports).toEqual(['Carburetor: text']);
    });

    describe.each([['a working', false], ['a broken', true]])('with %s console', (_name, isConsoleBroken) => {
        test('from subscribers reaches the handler, and the write does not throw', () => {
            const store = new Store({value: 0});
            const thrown = [Object.create(null) as unknown, hostileError()];
            let healthy = 0;

            thrown.forEach(error => store.subscribe(() => { throw error; }));
            store.subscribe(() => { healthy++; });

            const {reports, failures} = collect(() => store.set(1), isConsoleBroken);

            expect(healthy).toBe(1);
            expect(failures).toHaveLength(2);
            expect(failures[0]).toBe(thrown[0]);
            expect(failures[1]).toBe(thrown[1]);
            expect(reports).toHaveLength(2);
        });

        test('from event listeners does not stop the listeners after them', () => {
            const store = new Store({value: 0});
            const seen: number[] = [];

            store.on('ping', () => { throw Object.create(null); });
            store.on('ping', value => { seen.push(value); });

            const {reports, failures} = collect(() => store.ping(1), isConsoleBroken);

            expect(seen).toEqual([1]);
            expect([reports.length, failures.length]).toEqual([1, 1]);
        });

        test('from the watchers of a computed does not reach the writer', () => {
            const store = new Store({value: 1});
            const doubled = computed(read => read(store).value * 2);
            const seen: number[] = [];

            doubled.watch(() => { throw Object.create(null); });
            doubled.watch(value => { seen.push(value); });

            const {reports, failures} = collect(() => store.set(2), isConsoleBroken);

            expect(seen).toEqual([4]);
            expect([reports.length, failures.length]).toEqual([1, 1]);
        });

        test('from a rejected restore does not stop persist() from connecting', () => {
            class Rejecting extends Store {
                public restore(): void { throw Object.create(null); }
            }

            const store = new Rejecting({value: 0});
            const written: string[] = [];
            const storage = {
                getItem: (): string => '{"value":7}',
                setItem: (_key: string, value: string): void => { written.push(value); },
                removeItem: (): void => undefined,
            };
            let stop: (() => void) | undefined;

            const {reports} = collect(() => { stop = persist(store, {key: 'k', storage}); }, isConsoleBroken);

            expect(reports).toHaveLength(1);
            expect(reports[0]).toContain('could not be restored');
            store.set(3);
            stop?.();
            expect(written.at(-1)).toEqual('{"value":3}');
        });
    });
});
