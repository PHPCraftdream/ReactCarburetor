import {act} from 'react';
import {render} from '@testing-library/react';
import {AntiHookComponent, Carburetor, keyedComputed, shallowEqual} from '@/Carburetor';

interface IRows {
    items: Record<string, {title: string; tags: string[]}>;
}

class Rows extends Carburetor<IRows> {
    public rename(id: string, title: string): void {
        this.draft.items[id].title = title;
        this.emitUpdate();
    }

    public retag(id: string, tags: string[]): void {
        this.draft.items[id].tags = tags;
        this.emitUpdate();
    }
}

const makeRows = (): Rows => new Rows({items: {a: {title: 'A', tags: ['x']}, b: {title: 'B', tags: []}}});

describe('keyedComputed', () => {
    test('gives one key one value and evaluates it once for all readers', () => {
        const rows = makeRows();
        const evaluated: string[] = [];
        const title = keyedComputed((read, id: string) => {
            evaluated.push(id);

            return read(rows).items[id].title;
        });
        const first = title('a');

        expect(title('a')).toBe(first);
        expect(title('b')).not.toBe(first);
        expect([title('a').get(), first.get(), title('b').get()]).toEqual(['A', 'A', 'B']);
        expect(evaluated).toEqual(['a', 'b']);
    });

    test('keeps number and string keys apart', () => {
        const kind = keyedComputed((_read, key: string | number) => typeof key);

        expect([kind(1).get(), kind('1').get()]).toEqual(['number', 'string']);
    });

    test.each([[0, -0], [-0, 0]])('treats %o and %o as one key, whichever asks first', (first, second) => {
        const reciprocal = keyedComputed((_read, key: number) => 1 / key);

        expect(reciprocal(first).get()).toEqual(Infinity);
        expect(reciprocal(second)).toBe(reciprocal(first));
        expect(reciprocal(NaN)).toBe(reciprocal(NaN));
    });

    test('a write wakes only the readers of its key, and a changed prop follows the new key', () => {
        const rows = makeRows();
        const title = keyedComputed((read, id: string) => read(rows).items[id].title);
        const renders: string[] = [];

        class Row extends AntiHookComponent<{id: string; name: string}> {
            render() {
                renders.push(this.props.name);

                return <span className={this.props.name}>{this.useComputed(title(this.props.id))}</span>;
            }
        }

        const view = render(<><Row name="one" id="a"/><Row name="two" id="b"/></>);
        const text = (name: string): string | null | undefined => view.container.querySelector('.' + name)?.textContent;

        renders.length = 0;
        act(() => rows.rename('a', 'A2'));
        expect(renders).toEqual(['one']);
        expect(text('one')).toEqual('A2');

        view.rerender(<><Row name="one" id="b"/><Row name="two" id="b"/></>);
        act(() => rows.rename('b', 'B2'));
        expect([text('one'), text('two')]).toEqual(['B2', 'B2']);
        view.unmount();
    });

    test('applies equals to each key', () => {
        const rows = makeRows();
        const tags = keyedComputed((read, id: string) => [...read(rows).items[id].tags], {equals: shallowEqual});
        const value = tags('a');
        let wakes = 0;
        const stop = value.watch(() => { wakes++; });

        rows.retag('a', ['x']);
        expect(wakes).toEqual(0);
        rows.retag('a', ['x', 'y']);
        expect(wakes).toEqual(1);
        stop();
    });

    test('makes a new value once the old one was collected', () => {
        const rows = makeRows();
        const title = keyedComputed((read, id: string) => read(rows).items[id].title);
        const old = title('a');
        const deref = rstest.spyOn(WeakRef.prototype, 'deref').mockReturnValueOnce(undefined);

        try {
            const fresh = title('a');

            expect(fresh).not.toBe(old);
            expect(title('a')).toBe(fresh);
            expect(fresh.get()).toEqual('A');
        } finally {
            deref.mockRestore();
        }
    });

    test('a collected value frees its key, unless the key already has a newer one', () => {
        type TCollected = (held: unknown) => void;
        const registered: unknown[] = [];
        let collect: TCollected = () => undefined;
        const original = globalThis.FinalizationRegistry;
        const removed = rstest.spyOn(Map.prototype, 'delete');

        /** Keeps the callback, so the test plays the garbage collector. */
        class Registry {
            public constructor(callback: TCollected) { collect = callback; }
            public register(_value: object, held: unknown): void { registered.push(held); }
        }

        globalThis.FinalizationRegistry = Registry as unknown as typeof FinalizationRegistry;

        try {
            const kind = keyedComputed((_read, key: string) => key);
            const first = kind('a');
            const deref = rstest.spyOn(WeakRef.prototype, 'deref').mockReturnValueOnce(undefined);
            const second = kind('a');

            deref.mockRestore();
            expect(second).not.toBe(first);
            expect(registered).toHaveLength(2);

            // The first value is collected late: the key belongs to the second one by now.
            collect(registered[0]);
            expect(kind('a')).toBe(second);

            removed.mockClear();
            collect(registered[1]);
            expect(removed).toHaveBeenCalledWith('a');
            expect(kind('a')).not.toBe(second);

            // A stream of one-time keys leaves nothing behind once all of them are collected.
            registered.length = 0;
            for (let i = 0; i < 500; i++) kind('row' + i);
            removed.mockClear();
            registered.forEach(held => collect(held));
            expect(removed.mock.calls.map(([key]) => key)).toEqual(Array.from({length: 500}, (_, i) => 'row' + i));
            expect(removed.mock.results.every(({value}) => value === true)).toBe(true);
        } finally {
            globalThis.FinalizationRegistry = original;
            removed.mockRestore();
        }
    });
});
