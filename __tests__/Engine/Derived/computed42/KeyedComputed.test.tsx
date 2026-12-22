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
});
