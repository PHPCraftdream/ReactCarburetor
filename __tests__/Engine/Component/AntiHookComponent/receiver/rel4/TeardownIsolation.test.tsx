import * as React from 'react';
import {act, StrictMode} from 'react';
import {render} from '@testing-library/react';
import {rstest} from '@rstest/core';
import {AntiHookComponent, Carburetor, bind, diagnostics} from '@/Carburetor';
import type {ISubscribeOptions} from '@/Carburetor/Models/Store';
import type {TSubscriber} from '@/Carburetor/Models/Base';

interface IData {flag: boolean; left: number; right: number}
interface IEvents {saved: number}

/** A store whose registrations can be refused: after being made, or when asked to end. */
class Store extends Carburetor<IData, IEvents> {
    public readonly registered = new Set<string>();
    public refusesNext = false;
    public refusesBefore = false;
    public refusesEnd = false;
    public listeners = 0;

    public constructor(value = 1) {
        super({flag: true, left: value, right: value});
    }

    public subscribe(callback: TSubscriber, options: ISubscribeOptions = {}): string {
        if (this.refusesBefore) {
            this.refusesBefore = false;
            throw new Error('subscribe refused');
        }
        const id = super.subscribe(callback, options);
        this.registered.add(id);
        if (this.refusesNext) {
            this.refusesNext = false;
            throw new Error('subscribe refused');
        }

        return id;
    }

    public unsubscribe(id: string): void {
        if (this.refusesEnd) throw new Error('unsubscribe refused');
        super.unsubscribe(id);
        this.registered.delete(id);
    }

    public override on<K extends keyof IEvents>(name: K, listener: (payload: IEvents[K]) => void) {
        this.listeners++;
        const dispose = super.on(name, listener);

        return () => { this.listeners--; dispose(); };
    }

    public set(patch: Partial<IData>): void {
        this.update(draft => { Object.assign(draft, patch); });
    }
}

class Boundary extends React.Component<{children: React.ReactNode}, {message: string | undefined}> {
    public state: {message: string | undefined} = {message: undefined};
    public static getDerivedStateFromError(error: Error) { return {message: error.message}; }
    public render(): React.ReactNode { return this.state.message ?? this.props.children; }
}

/** Runs a scenario with React's and the engine's complaints kept off the console, collecting failures. */
const collecting = (scenario: () => void): unknown[] => {
    const failures: unknown[] = [];
    const complaints = rstest.spyOn(console, 'error').mockImplementation(() => undefined);

    diagnostics.setFailureHandler(error => { failures.push(error); });
    try {
        scenario();
    } finally {
        diagnostics.setFailureHandler(undefined);
        complaints.mockRestore();
    }

    return failures;
};

describe('a source that refuses to end a subscription', () => {
    test('costs the other sources of an unmounting component nothing', () => {
        const [first, second, third] = [new Store(), new Store(), new Store()];
        class Screen extends AntiHookComponent {
            private readonly linked = this.connect(third);
            public render(): React.ReactNode {
                return <b>{this.useCarburetor(first).left + this.useCarburetor(second).left + this.linked.left}</b>;
            }
        }
        const view = render(<Screen/>);

        const failures = collecting(() => {
            first.refusesEnd = true;
            view.unmount();
        });

        expect([second.registered.size, third.registered.size]).toEqual([0, 0]);
        expect(failures).toEqual([expect.objectContaining({message: 'unsubscribe refused'})]);
    });
});

describe('a source that refuses a registration', () => {
    test('leaves no registration behind a component that never subscribed', () => {
        const store = new Store();
        class Screen extends AntiHookComponent {
            public render(): React.ReactNode { return <b>{this.useCarburetor(store).left}</b>; }
        }
        store.refusesNext = true;

        collecting(() => {
            const view = render(<Boundary><Screen/></Boundary>);

            expect(view.container.textContent).toBe('subscribe refused');
        });

        expect(store.registered.size).toBe(0);
    });

    test('leaves none in the new source of a swap, nor in the old one', () => {
        const before = new Store();
        const after = new Store(2);
        class Screen extends AntiHookComponent<{store: Store}> {
            private readonly data = this.connect(() => this.props.store);
            public render(): React.ReactNode { return <b>{this.data.left}</b>; }
        }
        const view = render(<Boundary><Screen store={before}/></Boundary>);

        collecting(() => {
            after.refusesNext = true;
            view.rerender(<Boundary><Screen store={after}/></Boundary>);
        });

        expect(view.container.textContent).toBe('subscribe refused');
        expect([before.registered.size, after.registered.size]).toEqual([0, 0]);
    });

    test('while a selection moves its reads: the component renders and files them again', () => {
        const store = new Store();
        class Screen extends AntiHookComponent {
            private readonly picked = this.connectSelection(store, data => data.flag ? data.left : data.right);
            public render(): React.ReactNode { return <b>{this.picked()}</b>; }
        }
        const view = render(<Screen/>);

        collecting(() => {
            store.refusesBefore = true;
            act(() => store.set({flag: false}));
        });
        act(() => store.set({right: 5}));

        expect(view.container.textContent).toBe('5');
        view.unmount();
        expect(store.registered.size).toBe(0);
    });
});

describe('a cleanup that runs while its component unmounts', () => {
    test.each([
        ['', (node: React.ReactElement) => node],
        [' in StrictMode', (node: React.ReactElement) => <StrictMode>{node}</StrictMode>],
    ])('registers nothing%s', (_name, wrap) => {
        const store = new Store();
        const seen: number[] = [];
        let opened = 0;
        class Screen extends AntiHookComponent {
            @bind protected onSaved(value: number): void { seen.push(value); }
            @bind protected lateEffect(): void { opened++; }
            protected useEffects(): void {
                this.useEffect('listener', () => () => {
                    this.useEvent(store, 'saved', this.onSaved);
                    this.useEffect(this.lateEffect, []);
                }, []);
            }
            public render(): React.ReactNode { return <b/>; }
        }

        collecting(() => {
            render(wrap(<Screen/>)).unmount();
        });

        expect(store.listeners).toBe(0);
        expect(opened).toBe(0);
    });

    test.each([undefined, null, 0, false, ''])('hands a thrown %s to the failure handler as thrown', thrown => {
        class Screen extends AntiHookComponent {
            protected useEffects(): void {
                this.useEffect('cleanup', () => () => { throw thrown; }, []);
            }
            public render(): React.ReactNode { return <b/>; }
        }
        const view = render(<Screen/>);

        const failures = collecting(() => { view.unmount(); });

        expect(failures).toEqual([thrown]);
    });
});
