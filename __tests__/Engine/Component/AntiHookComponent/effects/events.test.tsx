import {act, StrictMode} from 'react';
import {render} from '@testing-library/react';
import {AntiHookComponent, Carburetor, bind} from '@/Carburetor';

interface IData {value: number}
interface IEvents {ping: number; pong: number}

class EventStore extends Carburetor<IData, IEvents> {
    public registrations = 0;
    public disposals = 0;

    public override on<K extends keyof IEvents>(name: K, listener: (payload: IEvents[K]) => void) {
        this.registrations++;
        const dispose = super.on(name, listener);
        return () => { this.disposals++; dispose(); };
    }

    public ping(value: number): void { this.emit('ping', value); }
    public pong(value: number): void { this.emit('pong', value); }
}

describe('component event subscriptions', () => {
    test('subscribes once across commits and releases on unmount', () => {
        const store = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent<{label: string}> {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void { this.useEvent(store, 'ping', this.receive); }
            render() { return <span>{this.props.label}</span>; }
        }
        const view = render(<View label="a"/>);
        view.rerender(<View label="b"/>);
        expect(store.registrations).toBe(1);
        act(() => store.ping(1));
        expect(values).toEqual([1]);
        view.unmount();
        expect(store.disposals).toBe(1);
        act(() => store.ping(2));
        expect(values).toEqual([1]);
    });

    test('replaces the registration when its store changes', () => {
        const first = new EventStore({value: 0});
        const second = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent<{store: EventStore}> {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void { this.useEvent(this.props.store, 'ping', this.receive); }
            render() { return <span/>; }
        }
        const view = render(<View store={first}/>);
        view.rerender(<View store={second}/>);
        act(() => { first.ping(1); second.ping(2); });
        expect(values).toEqual([2]);
        expect(first.disposals).toBe(1);
        view.unmount();
    });

    test('one handler serves two events of a store and keeps both registrations across commits', () => {
        const store = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent<{label: string}> {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void {
                this.useEvent(store, 'ping', this.receive);
                this.useEvent(store, 'pong', this.receive);
            }
            render() { return <span>{this.props.label}</span>; }
        }
        const view = render(<View label="a"/>);
        act(() => { store.ping(1); store.pong(2); });
        expect(values).toEqual([1, 2]);

        view.rerender(<View label="b"/>);
        expect([store.registrations, store.disposals]).toEqual([2, 0]);
        act(() => { store.pong(3); store.ping(4); });
        expect(values).toEqual([1, 2, 3, 4]);

        view.unmount();
        expect(store.disposals).toBe(2);
        act(() => { store.ping(5); store.pong(6); });
        expect(values).toEqual([1, 2, 3, 4]);
    });

    test('one handler listens to the same event of two stores', () => {
        const first = new EventStore({value: 0});
        const second = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void {
                this.useEvent(first, 'ping', this.receive);
                this.useEvent(second, 'ping', this.receive);
            }
            render() { return <span/>; }
        }
        const view = render(<View/>);
        act(() => { first.ping(1); second.ping(2); });
        expect(values).toEqual([1, 2]);
        view.unmount();
        expect([first.disposals, second.disposals]).toEqual([1, 1]);
    });

    test('of two events with one handler, only the one no longer declared ends', () => {
        const store = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent<{both: boolean}> {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void {
                if (this.props.both) this.useEvent(store, 'ping', this.receive);
                this.useEvent(store, 'pong', this.receive);
            }
            render() { return <span/>; }
        }
        const view = render(<View both/>);
        view.rerender(<View both={false}/>);
        act(() => { store.ping(1); store.pong(2); });
        expect(values).toEqual([2]);
        expect([store.registrations, store.disposals]).toEqual([2, 1]);

        view.rerender(<View both/>);
        act(() => { store.ping(3); store.pong(4); });
        expect(values).toEqual([2, 3, 4]);
        expect([store.registrations, store.disposals]).toEqual([3, 1]);
        view.unmount();
        expect(store.disposals).toBe(3);
    });

    test('declaring the same event twice in one pass registers it once', () => {
        const store = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void {
                this.useEvent(store, 'ping', this.receive);
                this.useEvent(store, 'ping', this.receive);
            }
            render() { return <span/>; }
        }
        const view = render(<View/>);
        act(() => store.ping(1));
        expect(values).toEqual([1]);
        view.unmount();
        expect([store.registrations, store.disposals]).toEqual([1, 1]);
    });

    test('outside useEffects a handler keeps one registration, apart from the declared ones', () => {
        const store = new EventStore({value: 0});
        const other = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent {
            @bind protected receive(value: number): void { values.push(value); }
            public listen(name: keyof IEvents): void { this.useEvent(other, name, this.receive); }
            protected useEffects(): void { this.useEvent(store, 'ping', this.receive); }
            render() { return <span/>; }
        }
        let instance: View | null = null;
        const view = render(<View ref={(value: View | null) => { instance = value; }}/>);
        const mounted = instance as unknown as View;

        mounted.listen('ping');
        mounted.listen('pong');
        act(() => { store.ping(1); other.ping(2); other.pong(3); });
        expect(values).toEqual([1, 3]);
        expect([other.registrations, other.disposals]).toEqual([2, 1]);

        act(() => { mounted.forceUpdate(); });
        act(() => other.pong(4));
        expect(values).toEqual([1, 3, 4]);
        view.unmount();
        expect([store.disposals, other.disposals]).toEqual([1, 2]);
    });

    test('StrictMode leaves one active event listener', () => {
        const store = new EventStore({value: 0});
        const values: number[] = [];
        class View extends AntiHookComponent {
            @bind protected receive(value: number): void { values.push(value); }
            protected useEffects(): void { this.useEvent(store, 'ping', this.receive); }
            render() { return <span/>; }
        }
        const view = render(<StrictMode><View/></StrictMode>);
        act(() => store.ping(3));
        expect(values).toEqual([3]);
        view.unmount();
        expect(store.registrations).toBe(store.disposals);
    });
});
