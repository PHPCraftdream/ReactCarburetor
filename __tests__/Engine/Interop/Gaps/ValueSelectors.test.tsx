import {act} from 'react';
import {render} from '@testing-library/react';
import {createResourceReader} from '@/Interop/createResourceReader';
import {useCarburetorValue} from '@/Interop';
import {rstest} from '@rstest/core';
import {Carburetor, diagnostics} from '@/Carburetor';
import type {IResourceResolution, IResourceSource, IResourceView} from '@/Carburetor/Models/Resource';
import {EResourceStatus} from '@/Carburetor/Models/Enums/EResourceStatus';
type Args = [];
class Source implements IResourceSource<{value: number}, Args> {
    public calls = 0;
    public subscriptions = new Map<string, () => void>();
    public nextId = 0;
    public pending: Promise<void> | undefined;
    public fieldView = true;
    public failSubscribe = false;
    public invalidated = false;
    public version = 0;
    public resolve(..._args: Args): IResourceResolution<{value: number}> {
        const view: IResourceView<{value: number}> = {
            status: EResourceStatus.Idle, isIdle: true, isPending: false, isSuccess: false, isError: false,
            data: undefined, error: undefined, updatedAt: undefined, refreshing: false,
            invalidated: this.invalidated, failed: false, stale: true,
        };
        const result: IResourceResolution<{value: number}> = {key: 'x', path: 'entry', present: false, view};
        if (this.fieldView) result.fieldView = (_resolution, record) => { record('entry.status'); return view; };
        return result;
    }
    public getVersion(): number { return this.version; }
    public subscribe(callback: () => void): string {
        if (this.failSubscribe) throw Error('subscribe failed');
        const id = `subscription-${++this.nextId}`;
        this.subscriptions.set(id, callback); return id;
    }
    public unsubscribe(id: string): void { this.subscriptions.delete(id); }
    public load(..._args: Args): Promise<void> { this.calls++; return this.pending ?? Promise.resolve(); }
}

describe('createResourceReader', () => {
    test('failed commit attachment restores the prior committed reader', () => {
        const source = new Source(); const reader = createResourceReader(source, 'entry');
        const old = reader.evaluate([], source.resolve(), view => view.status);
        reader.commit(old);
        const stop = reader.subscribe(() => {});
        source.failSubscribe = true;
        const next = reader.evaluate([], source.resolve(), view => view.stale);
        expect(() => reader.commit(next)).toThrow('subscribe failed');
        source.failSubscribe = false;
        expect(reader.getSnapshot(old)).toBe(old.token);
        expect(reader.getSnapshot(next)).toBe(next.token);
        expect(source.subscriptions.size).toBe(1);
        expect(() => stop()).not.toThrow();
        expect(source.subscriptions.size).toBe(0);
    });

    test('subscription failure during initial attachment is released', () => {
        const source = new Source(); source.failSubscribe = true;
        const reader = createResourceReader(source, 'entry');
        const candidate = reader.evaluate([], source.resolve(), view => view.status);
        reader.commit(candidate);
        expect(() => reader.subscribe(() => {})).toThrow('subscribe failed');
        expect(source.subscriptions.size).toBe(0);
        expect(() => reader.load()).not.toThrow();
        expect(source.calls).toBe(0);
    });

    test('legacy resolution without field view starts load without settlement ownership', () => {
        const source = new Source(); source.fieldView = false;
        let resolve!: () => void;
        source.pending = new Promise<void>(done => { resolve = done; });
        const reader = createResourceReader(source, 'entry');
        const candidate = reader.evaluate([], source.resolve(), view => view.status);
        reader.commit(candidate);
        const stop = reader.subscribe(() => {});
        reader.load();
        expect(source.calls).toBe(1);
        resolve();
        stop();
    });

    /** A committed, subscribed reader of the source. */
    const attach = (source: Source) => {
        const reader = createResourceReader(source, 'entry');
        reader.commit(reader.evaluate([], source.resolve(), view => view.status));

        return {reader, stop: reader.subscribe(() => {})};
    };

    test('a reader released by its own resolve starts no load', () => {
        const source = new Source();
        const {reader, stop} = attach(source);
        const resolve = source.resolve.bind(source);
        source.resolve = () => {
            stop();

            return resolve();
        };

        reader.load();

        expect(source.calls).toBe(0);
    });

    test('a reader released while its settled load resolves is not brought back', async () => {
        const source = new Source();
        let finish!: () => void;
        source.pending = new Promise<void>(done => { finish = done; });
        const {reader, stop} = attach(source);
        const resolve = source.resolve.bind(source);
        reader.load();
        // Invalidated meanwhile, so the settled load asks for another one.
        source.invalidated = true;
        source.resolve = () => {
            stop();

            return resolve();
        };

        finish();
        await source.pending;
        await Promise.resolve();
        reader.subscribe(() => {})();

        expect(source.subscriptions.size).toBe(0);
    });

    test('a release whose unsubscribe throws still lets go of the reader', () => {
        const source = new Source();
        const {reader, stop} = attach(source);
        const unsubscribe = source.unsubscribe.bind(source);
        source.unsubscribe = () => { throw Error('unsubscribe failed'); };

        expect(() => stop()).toThrow('unsubscribe failed');
        source.unsubscribe = unsubscribe;
        reader.load();

        expect(source.calls).toBe(0);
    });

    test('a rollback that throws too keeps the attachment error', () => {
        const source = new Source();
        const reader = createResourceReader(source, 'entry');
        reader.commit(reader.evaluate([], source.resolve(), view => view.status));
        source.failSubscribe = true;
        source.unsubscribe = () => { throw Error('unsubscribe failed'); };
        const silenced = rstest.spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            expect(() => reader.subscribe(() => {})).toThrow('subscribe failed');
        } finally {
            silenced.mockRestore();
        }
    });
});

describe('useCarburetorValue', () => {
    /** A hook over a store whose `subscribe` refuses on demand; the branch flips without changing the value. */
    const makeRefusing = () => {
        const store = new Carburetor({useOther: false, first: 'same', other: 'same'});
        const subscribe = store.subscribe.bind(store);
        const control = {refuse: false, refused: 0};

        store.subscribe = (callback, options) => {
            if (control.refuse) {
                control.refused++;
                throw new Error('subscribe failed');
            }

            return subscribe(callback, options);
        };

        const Title = () => <span>{useCarburetorValue(store, data => data.useOther ? data.other : data.first)}</span>;
        const flip = () => act(() => { store.update(draft => { draft.useOther = true; }); });

        return {store, control, Title, flip};
    };

    let silenced: {mockRestore: () => void};

    beforeEach(() => {
        silenced = rstest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        diagnostics.setFailureHandler(undefined);
        silenced.mockRestore();
    });

    test('a store that refuses the new subscription leaves the hook on the previous one', () => {
        const {store, control, Title, flip} = makeRefusing();
        const view = render(<Title/>);

        control.refuse = true;
        flip();
        control.refuse = false;
        act(() => { store.update(draft => { draft.useOther = false; }); });
        act(() => { store.update(draft => { draft.first = 'changed'; }); });

        expect(view.container.textContent).toBe('changed');
        view.unmount();
    });

    test('a refused subscription is attached again, so a write to the new path alone is shown', async () => {
        const {store, control, Title, flip} = makeRefusing();
        const view = render(<Title/>);

        control.refuse = true;
        flip();
        control.refuse = false;
        await act(() => Promise.resolve());
        act(() => { store.update(draft => { draft.other = 'changed'; }); });

        expect(view.container.textContent).toBe('changed');
        view.unmount();
    });

    test('a subscription refused again is not retried in a loop', async () => {
        const {control, Title, flip} = makeRefusing();
        const view = render(<Title/>);

        control.refuse = true;
        flip();
        await act(() => Promise.resolve());
        await act(() => Promise.resolve());

        expect(control.refused).toBe(2);
        view.unmount();
    });

    test('a source that registered before throwing keeps nothing, and a failed rollback hides no error', async () => {
        const store = new Carburetor({useOther: false, first: 'same', other: 'same'});
        const subscribe = store.subscribe.bind(store);
        const unsubscribe = store.unsubscribe.bind(store);
        const live = new Set<string>();
        const failures: string[] = [];
        let refuse = false;

        store.subscribe = (callback, options) => {
            const id = subscribe(callback, options);
            live.add(id);
            if (refuse) throw new Error('subscribe failed');

            return id;
        };
        store.unsubscribe = id => {
            unsubscribe(id);
            live.delete(id);
            if (refuse) throw new Error('unsubscribe failed');
        };
        diagnostics.setFailureHandler(error => { failures.push((error as Error).message); });

        const Title = () => <span>{useCarburetorValue(store, data => data.useOther ? data.other : data.first)}</span>;
        const view = render(<Title/>);

        refuse = true;
        act(() => { store.update(draft => { draft.useOther = true; }); });

        // The rollback is reported apart; the delivery still fails with the attachment's own error.
        expect(failures).toEqual(['unsubscribe failed', 'subscribe failed']);
        expect(live.size).toBe(1);

        refuse = false;
        await act(() => Promise.resolve());
        expect(live.size).toBe(1);
        view.unmount();
        expect(live.size).toBe(0);
    });

    test('an inline selector that turns 0 into -0 over an unchanged store is rendered', () => {
        const store = new Carburetor({amount: 0});
        const Signed = ({negative}: {negative: boolean}) => {
            const value = useCarburetorValue(store, data => negative ? -data.amount : data.amount);

            return <span>{String(1 / value)}</span>;
        };
        const view = render(<Signed negative={false}/>);

        expect(view.container.textContent).toBe('Infinity');
        view.rerender(<Signed negative/>);
        expect(view.container.textContent).toBe('-Infinity');
        view.unmount();
    });
});
