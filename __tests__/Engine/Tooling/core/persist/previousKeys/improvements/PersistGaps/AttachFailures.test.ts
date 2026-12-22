import {Carburetor} from '@/Carburetor';
import {persist} from '@/Carburetor/Tooling/persist';
import type {ISubscribeOptions} from '@/Carburetor/Models/Store';
import type {TSubscriber} from '@/Carburetor/Models/Base';

interface IData {
    a: number;
    b: number;
    c: number;
}

/** A store whose registrations can be refused: after being made, or when asked to end. */
class Refusing extends Carburetor<IData> {
    public readonly registered = new Set<string>();
    /** The number of the `subscribe` call that registers and then throws. */
    public refusedCall = 0;
    public stuck: string | undefined;
    private calls = 0;

    public constructor() {
        super({a: 1, b: 1, c: 1});
    }

    public subscribe(callback: TSubscriber, options: ISubscribeOptions = {}): string {
        const id = super.subscribe(callback, options);
        this.registered.add(id);
        if (++this.calls === this.refusedCall) throw new Error('subscribe refused');

        return id;
    }

    public unsubscribe(id: string): void {
        if (id === this.stuck) throw new Error('unsubscribe refused');
        super.unsubscribe(id);
        this.registered.delete(id);
    }

    public set(field: keyof IData, value: number): void {
        this.update(draft => { draft[field] = value; });
    }
}

const makeStorage = () => {
    const written: Array<[string, string]> = [];

    return {
        written,
        getItem: (): string | null => null,
        setItem: (key: string, value: string): void => { written.push([key, value]); },
        removeItem: (): void => undefined,
    };
};

const nextTask = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

const partitions = ['a', 'b', 'c'];

describe.each([
    ['partitions', partitions, true, 3],
    ['partitions, uncoalesced', partitions, false, 3],
    ['the whole store', undefined, true, 1],
    ['the whole store, uncoalesced', undefined, false, 1],
] as const)('persist() of %s', (_name, branches, coalesce, refusedCall) => {
    test('a refused registration leaves nothing attached and nothing writing', async () => {
        const store = new Refusing();
        const storage = makeStorage();

        store.refusedCall = refusedCall;

        expect(() => persist(store, {key: 'k', storage, partitions: branches, coalesce}))
            .toThrow('subscribe refused');
        expect(store.registered.size).toBe(0);

        store.set('a', 2);
        await nextTask();
        expect(storage.written).toEqual([]);
    });

    test('a registration that refuses to end does not keep the others, nor the last write', async () => {
        const store = new Refusing();
        const storage = makeStorage();
        const stop = persist(store, {key: 'k', storage, partitions: branches, coalesce});
        const [first] = store.registered;

        store.set('b', 5);
        store.stuck = first;

        expect(() => stop()).toThrow('unsubscribe refused');
        expect(store.registered.size).toBe(1);
        expect(storage.written.some(([, value]) => value.includes('5'))).toBe(true);

        const writes = storage.written.length;

        store.set('a', 9);
        await nextTask();
        expect(storage.written).toHaveLength(writes);
    });
});
