import {Carburetor, diagnostics, ICarburetorSubscription, waitForUpdate} from '@/Carburetor';

/** A minimal source whose `unsubscribe` always throws; `notify` runs the callback handed to subscribe(). */
const brokenSource = (): {
    source: ICarburetorSubscription;
    unsubscribed: string[];
    notify: () => void;
} => {
    const unsubscribed: string[] = [];
    let callback: (() => void) | undefined;

    return {
        unsubscribed,
        notify: () => callback?.(),
        source: {
            getUID: () => 'broken-source',
            getVersion: () => 0,
            subscribe: (listener) => {
                callback = listener;

                return 'subscription-1';
            },
            unsubscribe: (id) => {
                unsubscribed.push(id);
                throw new Error('unsubscribe failed');
            },
        },
    };
};

describe('waitForUpdate with a source that cannot be released', () => {
    const reported: Array<{error: unknown; source: string}> = [];

    beforeEach(() => {
        reported.length = 0;
        diagnostics.setFailureHandler((error, source) => { reported.push({error, source}); });
    });

    afterEach(() => {
        diagnostics.setFailureHandler(undefined);
    });

    const unsubscribeFailures = (): number => reported.filter((entry) => entry.source === 'teardown'
        && entry.error instanceof Error && entry.error.message === 'unsubscribe failed').length;

    test('an update resolves the promise, releases once, and reports the failure', async () => {
        const {source, unsubscribed, notify} = brokenSource();
        const updated = waitForUpdate(source, 60_000);

        expect(() => notify()).not.toThrow();
        notify();

        await expect(updated).resolves.toBeUndefined();
        expect(unsubscribed).toEqual(['subscription-1']);
        expect(unsubscribeFailures()).toBe(1);
    });

    test('the timeout rejects the promise instead of leaving it pending', async () => {
        const {source, unsubscribed} = brokenSource();

        await expect(waitForUpdate(source, 20)).rejects.toThrow(/no update within 20ms/);
        expect(unsubscribed).toEqual(['subscription-1']);
        expect(unsubscribeFailures()).toBe(1);
    });

    test('a store disposed while waiting rejects the promise, and its dispose does not throw', async () => {
        const unsubscribed: string[] = [];

        class BrokenStore extends Carburetor<{value: number}> {
            public override unsubscribe(id: string): void {
                unsubscribed.push(id);
                throw new Error('unsubscribe failed');
            }
        }

        const store = new BrokenStore({value: 0});
        const updated = waitForUpdate(store, 60_000);

        expect(() => store.dispose()).not.toThrow();

        await expect(updated).rejects.toThrow(/the store was disposed/);
        expect(unsubscribed).toHaveLength(1);
        expect(unsubscribeFailures()).toBe(1);
    });
});
