import {
    Carburetor, EDevToolsAction, EDevToolsMessageType, IDevToolsConnection, IDevToolsMessage, connectDevTools,
    diagnostics,
} from '@/Carburetor';

class Counter extends Carburetor<{value: number}> {
    public readonly unsubscribed: string[] = [];

    public bump(): void {
        this.draft.value++;
        this.emitUpdate();
    }

    public override unsubscribe(id: string): void {
        this.unsubscribed.push(id);
        super.unsubscribe(id);
    }
}

describe('connectDevTools', () => {
    test('ignores malformed dispatches, applies own jump entries, and disposes both subscriptions', () => {
        const store = new Carburetor({value: 1});
        let listener: ((message: IDevToolsMessage) => void) | undefined;
        let unsubscribed = false;
        const connection: IDevToolsConnection = {
            init: () => {}, send: () => {},
            subscribe: callback => { listener = callback; return () => { unsubscribed = true; }; }
        };
        let storeUnsubscribed = false;
        const originalUnsubscribe = store.unsubscribe.bind(store);
        store.unsubscribe = id => { storeUnsubscribed = true; originalUnsubscribe(id); };
        const dispose = connectDevTools({value: store}, {extension: {connect: () => connection}});
        listener?.({type: EDevToolsMessageType.Dispatch, payload: undefined, state: '{'});
        listener?.({
            type: EDevToolsMessageType.Dispatch,
            payload: {type: EDevToolsAction.JumpToState},
            state: JSON.stringify({value: {value: 7}}),
        });
        expect(store.getData().value).toBe(7);
        listener?.({type: EDevToolsMessageType.Dispatch, payload: {type: 'OTHER'}, state: '{'});
        dispose();
        expect(storeUnsubscribed).toBe(true);
        expect(unsubscribed).toBe(true);
    });
    test('ignores empty state and unsupported dispatch actions without changing stores', () => {
        const store = new Carburetor({value: 1});
        let listener: ((message: IDevToolsMessage) => void) | undefined;
        const connection: IDevToolsConnection = {
            init: () => {}, send: () => {},
            subscribe: callback => { listener = callback; return () => {}; },
        };
        const dispose = connectDevTools({value: store}, {extension: {connect: () => connection}});
        listener?.({type: EDevToolsMessageType.Dispatch, payload: {type: EDevToolsAction.JumpToState}, state: ''});
        listener?.({
            type: EDevToolsMessageType.Dispatch,
            payload: {type: 'OTHER'},
            state: JSON.stringify({value: {value: 9}}),
        });
        expect(store.getData().value).toBe(1);
        dispose();
    });
});

describe('connectDevTools that fails while connecting', () => {
    /** An extension whose connection refuses the listener; `sent` records every published action. */
    const refusing = (failure: Error): {sent: string[]; extension: {connect: () => IDevToolsConnection}} => {
        const sent: string[] = [];
        const connection: IDevToolsConnection = {
            init: () => {}, send: (action) => { sent.push(action); },
            subscribe: () => { throw failure; },
        };

        return {sent, extension: {connect: () => connection}};
    };

    test('an extension that refuses to subscribe throws its own error and leaves no store subscription', () => {
        const store = new Counter({value: 1});
        const failure = new Error('extension refused');
        const {sent, extension} = refusing(failure);

        expect(() => connectDevTools({value: store}, {extension})).toThrow(failure);

        store.bump();

        expect(sent).toEqual([]);
        expect(store.unsubscribed).toHaveLength(1);
    });

    test('a store that refuses to subscribe takes back the subscriptions made before it, and only those', () => {
        const first = new Counter({value: 1});
        const failure = new Error('store refused');
        const second = new Counter({value: 2});
        second.subscribe = () => { throw failure; };
        const sent: string[] = [];
        const connection: IDevToolsConnection = {
            init: () => {}, send: (action) => { sent.push(action); }, subscribe: () => () => {},
        };

        expect(() => connectDevTools({first, second}, {extension: {connect: () => connection}})).toThrow(failure);

        first.bump();

        expect(sent).toEqual([]);
        expect(first.unsubscribed).toHaveLength(1);
        expect(second.unsubscribed).toEqual([]);
    });

    test('a rollback that fails is reported and does not replace the connection error', () => {
        class Stubborn extends Counter {
            public override unsubscribe(): void { throw new Error('rollback failed'); }
        }
        const store = new Stubborn({value: 1});
        const failure = new Error('extension refused');
        const reported: unknown[] = [];
        diagnostics.setFailureHandler((error) => { reported.push(error); });

        try {
            expect(() => connectDevTools({value: store}, {extension: refusing(failure).extension})).toThrow(failure);
        } finally {
            diagnostics.setFailureHandler(undefined);
        }

        expect(reported.some((entry) => entry instanceof Error && entry.message === 'rollback failed')).toBe(true);
    });

    test('a connection that succeeds keeps publishing until it is disposed', () => {
        const store = new Counter({value: 1});
        const sent: string[] = [];
        const connection: IDevToolsConnection = {
            init: () => {}, send: (action) => { sent.push(action); }, subscribe: () => () => {},
        };
        const dispose = connectDevTools({value: store}, {extension: {connect: () => connection}});

        store.bump();
        dispose();
        store.bump();

        expect(sent).toEqual(['value/update']);
    });
});
