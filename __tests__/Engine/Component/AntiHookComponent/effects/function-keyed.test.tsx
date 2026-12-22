import * as React from 'react';
import {render} from '@testing-library/react';
import {AntiHookComponent, bind, Carburetor, computed, diagnostics} from "@/Carburetor";
import {C} from '@/Carburetor/Component/Models/ComponentSymbols';
import {act} from '../support';

interface IProps {
    interval: number;
}

const log: string[] = [];

beforeEach(() => {
    log.length = 0;
});

// Module-level effect functions: stable references, usable as their own keys.
const tick = (): (() => void) => {
    log.push('setup');

    return () => {
        log.push('cleanup');
    };
};

describe('<AntiHookComponent /> function-keyed effects', () => {
    test('a stable effect function keys its own effect', () => {
        interface ICfgProps {
            cfg: {interval: number};
        }

        class Ticker extends AntiHookComponent<ICfgProps> {
            protected useEffects(): void {
                this.useEffect(tick, [this.props.cfg.interval]);
            }

            render() {
                return <div/>;
            }
        }

        const ref = React.createRef<Ticker>();
        const {rerender, unmount} = render(<Ticker ref={ref} cfg={{interval: 1}}/>);

        expect(log).toEqual(['setup']);

        // Same deps: a forced pass over the props gate re-runs useEffects,
        // but the effect is neither re-run nor cleaned up.
        act(() => {
            ref.current!.forceUpdate();
        });

        expect(log).toEqual(['setup']);

        // Changed deps: the first run's cleanup runs before the second setup.
        rerender(<Ticker ref={ref} cfg={{interval: 2}}/>);

        expect(log).toEqual(['setup', 'cleanup', 'setup']);

        unmount();

        expect(log).toEqual(['setup', 'cleanup', 'setup', 'cleanup']);
    });

    test('two different effect functions do not collide', () => {
        let pulseSetups = 0;
        let pulseCleanups = 0;

        const pulse = (): (() => void) => {
            pulseSetups++;

            return () => {
                pulseCleanups++;
            };
        };

        class Duo extends AntiHookComponent<IProps> {
            protected useEffects(): void {
                this.useEffect(tick, [this.props.interval]);
                this.useEffect(pulse, [this.props.interval]);
            }

            render() {
                return <div/>;
            }
        }

        const {unmount} = render(<Duo interval={1}/>);

        expect(pulseSetups).toEqual(1);

        unmount();

        expect(log).toEqual(['setup', 'cleanup']);
        expect(pulseCleanups).toEqual(1);
    });
});

describe('<AntiHookComponent /> effects behind a condition', () => {
    interface IOpenProps {
        open: boolean;
        label?: string;
    }

    interface IChannelData {
        value: number;
    }

    class Channel extends Carburetor<IChannelData, {ping: number}> {
        public set(value: number): void { this.setData({value}); }
        public ping(value: number): void { this.emit('ping', value); }
    }

    const selectValue = (data: {readonly value: number}): number => data.value;

    test('a name equal to the function name is another effect, and unmount follows the declarations', () => {
        const order: string[] = [];
        const poll = () => () => { order.push('function'); };

        class Both extends AntiHookComponent<IOpenProps> {
            protected useEffects(): void {
                this.useEffect(poll, []);
                this.useEffect('poll', () => () => { order.push('name'); }, []);
                if (this.props.open) this.useEffect('extra', () => () => { order.push('extra'); }, []);
            }

            render() {
                return <div/>;
            }
        }

        const {rerender, unmount} = render(<Both open/>);

        rerender(<Both open={false}/>);
        expect(order).toEqual(['extra']);
        unmount();
        expect(order).toEqual(['extra', 'function', 'name']);
    });

    test('a named effect is cleaned up when it stops being declared, and runs again when it returns', () => {
        const calls: string[] = [];

        class Socket extends AntiHookComponent<IOpenProps> {
            protected useEffects(): void {
                if (!this.props.open) return;

                this.useEffect('socket', () => {
                    calls.push('open');

                    return () => { calls.push('close'); };
                }, []);
            }

            render() {
                return <div/>;
            }
        }

        const {rerender, unmount} = render(<Socket open/>);

        rerender(<Socket open label="kept"/>);
        expect(calls).toEqual(['open']);

        rerender(<Socket open={false}/>);
        expect(calls).toEqual(['open', 'close']);

        rerender(<Socket open/>);
        expect(calls).toEqual(['open', 'close', 'open']);

        unmount();
        expect(calls).toEqual(['open', 'close', 'open', 'close']);
    });

    test('a function-keyed effect follows the condition too', () => {
        class Ticker extends AntiHookComponent<IOpenProps> {
            protected useEffects(): void {
                if (this.props.open) this.useEffect(tick, []);
            }

            render() {
                return <div/>;
            }
        }

        const {rerender, unmount} = render(<Ticker open/>);

        rerender(<Ticker open={false}/>);
        expect(log).toEqual(['setup', 'cleanup']);

        unmount();
        expect(log).toEqual(['setup', 'cleanup']);
    });

    test('a store effect and an event stop listening, and an unchanged one keeps its registration', () => {
        const channel = new Channel({value: 0});
        const seen: string[] = [];

        class Listener extends AntiHookComponent<IOpenProps> {
            @bind protected onValue(value: number): void { seen.push('value:' + value); }
            @bind protected onPing(value: number): void { seen.push('ping:' + value); }

            protected useEffects(): void {
                if (!this.props.open) return;

                this.useStoreEffect('value', channel, selectValue, this.onValue);
                this.useEvent(channel, 'ping', this.onPing);
            }

            render() {
                return <div/>;
            }
        }

        const {rerender, unmount} = render(<Listener open/>);

        rerender(<Listener open label="kept"/>);
        act(() => { channel.set(1); channel.ping(1); });
        expect(seen).toEqual(['value:0', 'value:1', 'ping:1']);

        rerender(<Listener open={false}/>);
        act(() => { channel.set(2); channel.ping(2); });
        expect(seen).toEqual(['value:0', 'value:1', 'ping:1']);

        unmount();
    });

    test('a throwing cleanup is reported and does not stop the ones after it', () => {
        const boom = new Error('cleanup failed');
        const failures: unknown[] = [];
        let closed = 0;

        class Pair extends AntiHookComponent<IOpenProps> {
            protected useEffects(): void {
                if (!this.props.open) return;

                this.useEffect('a', () => () => { throw boom; }, []);
                this.useEffect('b', () => () => { closed++; }, []);
            }

            render() {
                return <div/>;
            }
        }

        const original = console.error;
        console.error = () => undefined;
        diagnostics.setFailureHandler(error => { failures.push(error); });

        try {
            const {rerender, unmount} = render(<Pair open/>);

            rerender(<Pair open={false}/>);
            expect(closed).toEqual(1);
            expect(failures).toEqual([boom]);

            unmount();
            expect(closed).toEqual(1);
        } finally {
            diagnostics.setFailureHandler(undefined);
            console.error = original;
        }
    });

    test.each([['a working', false], ['a broken', true]])(
        'a cleanup failure without a text form costs no other resource, with %s console',
        (_name, isConsoleBroken) => {
            const thrown: unknown[] = [Object.create(null), new Error('second')];
            const failures: unknown[] = [];
            const channel = new Channel({value: 0});
            const seen: number[] = [];
            let closed = 0;

            class Mixed extends AntiHookComponent<IOpenProps> {
                @bind protected onPing(value: number): void { seen.push(value); }

                protected useEffects(): void {
                    if (!this.props.open) return;

                    this.useEffect('a', () => () => { throw thrown[0]; }, []);
                    this.useEffect('b', () => () => { closed++; throw thrown[1]; }, []);
                    this.useStoreEffect('c', channel, selectValue, () => () => { closed++; });
                    this.useEvent(channel, 'ping', this.onPing);
                }

                render() {
                    return <div/>;
                }
            }

            const original = console.error;

            console.error = () => { if (isConsoleBroken) throw new Error('console is broken'); };
            diagnostics.setFailureHandler(error => { failures.push(error); });

            try {
                const {rerender, unmount} = render(<Mixed open/>);

                act(() => { channel.ping(1); });
                rerender(<Mixed open={false}/>);
                act(() => { channel.ping(2); });

                expect(closed).toEqual(2);
                expect(seen).toEqual([1]);
                expect(failures).toHaveLength(2);
                expect(failures[0]).toBe(thrown[0]);
                expect(failures[1]).toBe(thrown[1]);

                // Everything went with the pass: unmount finds nothing to clean up a second time.
                unmount();
                expect(closed).toEqual(2);
                expect(failures).toHaveLength(2);
            } finally {
                diagnostics.setFailureHandler(undefined);
                console.error = original;
            }
        }
    );

    test('replacing and unmounting report every cleanup failure without a text form', () => {
        const failures: unknown[] = [];

        class Pair extends AntiHookComponent<{label: string}> {
            protected useEffects(): void {
                this.useEffect('a', () => () => { throw Object.create(null); }, [this.props.label]);
                this.useEffect('b', () => () => { throw Object.create(null); }, [this.props.label]);
            }

            protected unUseEffects(): void { throw Object.create(null); }

            render() {
                return <div/>;
            }
        }

        const original = console.error;

        console.error = () => undefined;
        diagnostics.setFailureHandler(error => { failures.push(error); });

        try {
            const instance = new Pair({label: 'one'});
            const pass = instance as unknown as {props: {label: string}} & Record<symbol, () => void>;

            pass[C.runEffectPass]();
            pass.props = {label: 'two'};
            expect(() => pass[C.runEffectPass]()).not.toThrow();
            expect(failures).toHaveLength(2);
            expect(() => instance.componentWillUnmount()).not.toThrow();
            expect(failures).toHaveLength(5);
        } finally {
            diagnostics.setFailureHandler(undefined);
            console.error = original;
        }
    });

    test('an effect declared outside useEffects lives until unmount', () => {
        const calls: string[] = [];

        class Manual extends AntiHookComponent<IOpenProps> {
            public componentDidMount(): void {
                super.componentDidMount();
                this.useEffect('manual', () => () => { calls.push('close'); }, []);
            }

            render() {
                return <div/>;
            }
        }

        const {rerender, unmount} = render(<Manual open/>);

        rerender(<Manual open={false}/>);
        expect(calls).toEqual([]);

        unmount();
        expect(calls).toEqual(['close']);
    });

    test('a pass that throws ends nothing itself, and unmount cleans up once', () => {
        const calls: string[] = [];

        class Fragile extends AntiHookComponent<IOpenProps> {
            protected useEffects(): void {
                if (!this.props.open) throw new Error('pass failed');

                this.useEffect('socket', () => () => { calls.push('close'); }, []);
            }

            render() {
                return <div/>;
            }
        }

        class Boundary extends React.Component<{children: React.ReactNode}, {failed: boolean}> {
            public state = {failed: false};

            public static getDerivedStateFromError(): {failed: boolean} {
                return {failed: true};
            }

            render() {
                return this.state.failed ? <i/> : this.props.children;
            }
        }

        const original = console.error;
        console.error = () => undefined;

        try {
            const {rerender, unmount, container} = render(<Boundary><Fragile open/></Boundary>);

            rerender(<Boundary><Fragile open={false}/></Boundary>);
            expect(container.querySelector('i')).not.toBeNull();
            expect(calls).toEqual(['close']);

            unmount();
            expect(calls).toEqual(['close']);
        } finally {
            console.error = original;
        }
    });

    test('StrictMode leaves nothing open after the condition turns off', () => {
        let opened = 0;
        let closed = 0;

        class Socket extends AntiHookComponent<IOpenProps> {
            protected useEffects(): void {
                if (!this.props.open) return;

                this.useEffect('socket', () => {
                    opened++;

                    return () => { closed++; };
                }, []);
            }

            render() {
                return <div/>;
            }
        }

        const view = (open: boolean) => <React.StrictMode><Socket open={open}/></React.StrictMode>;
        const {rerender, unmount} = render(view(true));

        expect(opened - closed).toEqual(1);
        rerender(view(false));
        expect(opened - closed).toEqual(0);
        rerender(view(true));
        expect(opened - closed).toEqual(1);
        unmount();
        expect(opened - closed).toEqual(0);
    });

    test('a store effect over a computed follows the condition', () => {
        const channel = new Channel({value: 1});
        const doubled = computed(read => read(channel).value * 2);
        const seen: number[] = [];

        class Watcher extends AntiHookComponent<IOpenProps> {
            @bind protected onValue(value: number): void { seen.push(value); }

            protected useEffects(): void {
                if (this.props.open) this.useStoreEffect('doubled', doubled, this.onValue);
            }

            render() {
                return <div/>;
            }
        }

        const {rerender, unmount} = render(<Watcher open/>);

        act(() => { channel.set(2); });
        rerender(<Watcher open={false}/>);
        act(() => { channel.set(3); });
        expect(seen).toEqual([2, 4]);

        // Declared again, it starts over with the value of now.
        rerender(<Watcher open/>);
        expect(seen).toEqual([2, 4, 6]);
        unmount();
    });
});
