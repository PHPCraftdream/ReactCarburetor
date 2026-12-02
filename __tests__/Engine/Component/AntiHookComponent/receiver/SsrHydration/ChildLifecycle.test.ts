import {rstest} from '@rstest/core';
import {CarburetorScope, carburetorToken, ICarburetorToken} from '@/Carburetor';
import {SCOPE_TESTING_VISIT} from '@/Carburetor/Store/Utils/Models';

describe('child scope lifecycle', () => {
    test('nested children dispose in reverse order before parent values, continuing on errors', () => {
        const events: string[] = [];
        const parent = new CarburetorScope();
        const base = carburetorToken(() => ({}), 'cr2/life-parent');
        parent.set(base, {dispose: () => events.push('parent')});
        const firstToken = carburetorToken(() => ({dispose: () => events.push('first')}), 'cr2/life-first');
        const badToken = carburetorToken(
            () => ({dispose: () => { events.push('bad'); throw Error('bad'); }}),
            'cr2/life-bad');
        const nestedToken = carburetorToken(() => ({dispose: () => events.push('nested')}), 'cr2/life-nested');
        const first = parent.child([firstToken]);
        first.get(firstToken);
        const bad = parent.child([badToken]);
        bad.get(badToken);
        const nested = bad.child([nestedToken]);
        nested.get(nestedToken);
        expect(() => parent.dispose()).toThrow('bad');
        expect(events).toEqual(['nested', 'bad', 'first', 'parent']);
    });

    /** An owner whose `dispose` cannot even be read: a getter that throws, as a Proxy trap may. */
    const unreadable = (events: string[]): object => Object.defineProperty({}, 'dispose', {
        get: () => { events.push('read unreadable'); throw new Error('unreadable dispose'); },
    });

    test('an owner whose dispose cannot be read does not stop the others from closing', () => {
        const events: string[] = [];
        const scope = new CarburetorScope();
        const first = carburetorToken(() => ({dispose: () => events.push('first')}), 'cr3/read-first');
        const broken = carburetorToken(() => unreadable(events), 'cr3/read-broken');
        const last = carburetorToken(() => ({dispose: () => events.push('last')}), 'cr3/read-last');
        const nested = carburetorToken(() => ({dispose: () => events.push('child')}), 'cr3/read-child');
        const child = scope.child([nested]);

        scope.get(first);
        scope.get(broken);
        scope.get(last);
        child.get(nested);

        expect(() => scope.dispose()).toThrow('unreadable dispose');
        // Reverse order of ownership, the child before the parent's own owners, and every owner reached.
        expect(events).toEqual(['child', 'last', 'read unreadable', 'first']);
        expect(scope.has(first)).toBe(false);
        expect(scope.has(broken)).toBe(false);
        expect(scope.has(last)).toBe(false);
        expect(child.has(nested)).toBe(false);
    });

    test('a scope whose owner could not be read is closed for good: it refuses work and does not retry', () => {
        const events: string[] = [];
        const scope = new CarburetorScope();
        const broken = carburetorToken(() => unreadable(events), 'cr3/read-once');

        scope.get(broken);

        expect(() => scope.dispose()).toThrow('unreadable dispose');
        expect(() => scope.dispose()).not.toThrow();
        expect(events).toEqual(['read unreadable']);
        expect(() => scope.get(broken)).toThrow(/disposed/);
    });

    test('the first of several failures reaches the caller and every owner is still closed', () => {
        const events: string[] = [];
        const scope = new CarburetorScope();
        const early = carburetorToken(() => ({dispose: () => { events.push('early'); throw new Error('early'); }}),
            'cr3/multi-early');
        const broken = carburetorToken(() => unreadable(events), 'cr3/multi-broken');
        const late = carburetorToken(() => ({dispose: () => { events.push('late'); throw new Error('late'); }}),
            'cr3/multi-late');

        scope.get(early);
        scope.get(broken);
        scope.get(late);

        // Closed in reverse: `late` fails first, and that is the error the caller sees.
        expect(() => scope.dispose()).toThrow('late');
        expect(events).toEqual(['late', 'read unreadable', 'early']);
    });

    test('an owner is disposed once when a factory closes the scope and returns it', () => {
        const scope = new CarburetorScope();
        let calls = 0;
        const service = {dispose: () => { calls++; }};
        const owner = carburetorToken(() => service, 'cr3/twice-owner');
        const closer = carburetorToken((own) => {
            own.dispose();

            return service;
        }, 'cr3/twice-closer');

        scope.get(owner);

        expect(() => scope.get(closer)).toThrow(/disposed/);
        expect(calls).toBe(1);
    });

    /** A function with a `dispose` method: a callable owner, which is not `typeof` "object". */
    const callable = (onDispose: () => void): (() => string) =>
        Object.assign(() => 'callable', {dispose: onDispose});

    test('a function owner is disposed once when a factory closes the scope and returns it', () => {
        const scope = new CarburetorScope();
        let calls = 0;
        const service = callable(() => { calls++; });
        const owner = carburetorToken(() => service, 'cr4/twice-function-owner');
        const closer = carburetorToken((own) => {
            own.dispose();

            return service;
        }, 'cr4/twice-function-closer');

        scope.get(owner);

        expect(() => scope.get(closer)).toThrow(/disposed/);
        expect(calls).toBe(1);
    });

    test('a function a factory made, while closing the scope, is still disposed', () => {
        const scope = new CarburetorScope();
        let calls = 0;
        const closer = carburetorToken((own) => {
            own.dispose();

            return callable(() => { calls++; });
        }, 'cr4/twice-function-fresh');

        expect(() => scope.get(closer)).toThrow(/disposed/);
        expect(calls).toBe(1);
    });

    test('an object a factory made, while closing the scope, is still disposed', () => {
        const scope = new CarburetorScope();
        let calls = 0;
        const closer = carburetorToken((own) => {
            own.dispose();

            return {dispose: () => { calls++; }};
        }, 'cr3/twice-fresh');

        expect(() => scope.get(closer)).toThrow(/disposed/);
        expect(calls).toBe(1);
    });

    test('closing a parent with many children closes each once, in reverse order, with none left attached', () => {
        const events: string[] = [];

        /** How many instances the parent still reaches, taken while each child is closing. */
        const reachable: number[] = [];
        const parent = new CarburetorScope();
        const children = Array.from({length: 200}, (_, index) => {
            const token = carburetorToken(() => ({
                dispose: () => {
                    let reached = 0;

                    parent[SCOPE_TESTING_VISIT](() => { reached++; });
                    reachable.push(reached);
                    events.push('c' + index);
                },
            }), 'cr3/many-' + index);
            const child = parent.child([token]);

            child.get(token);

            return child;
        });
        const closes = children.map(child => rstest.spyOn(child, 'dispose'));

        parent.dispose();

        expect(events).toEqual(children.map((_, index) => 'c' + (children.length - 1 - index)));
        // Detached before any of them closes: the parent reaches none of its children's instances
        // while they close, and closes each of them exactly once.
        expect(reachable).toEqual(children.map(() => 0));
        closes.forEach(close => expect(close).toHaveBeenCalledTimes(1));
        // A child closed on its own afterwards finds nothing to detach from and does not throw.
        children.forEach(child => expect(() => child.dispose()).not.toThrow());
        expect(events).toHaveLength(children.length);
    });

    test('a child closed on its own leaves its siblings attached to the parent', () => {
        const events: string[] = [];
        const parent = new CarburetorScope();
        const tokens = ['a', 'b', 'c'].map(name =>
            carburetorToken(() => ({dispose: () => events.push(name)}), 'cr3/sibling-' + name));
        const children = tokens.map(token => {
            const child = parent.child([token]);

            child.get(token);

            return child;
        });

        const closeSecond = rstest.spyOn(children[1], 'dispose');

        children[1].dispose();
        parent.dispose();

        expect(events).toEqual(['b', 'c', 'a']);
        // Detached when it closed: the parent did not close it a second time.
        expect(closeSecond).toHaveBeenCalledTimes(1);
    });

    test('closed scopes reject operations and disposed parents reject children', () => {
        const parent = new CarburetorScope();
        const token = carburetorToken(() => ({}), 'cr2/closed');
        const child = parent.child([token]);
        child.dispose();
        expect(() => child.get(token)).toThrow(/disposed/);
        expect(() => child.set(token, {})).toThrow(/disposed/);
        expect(() => child.hydrate({}, [token])).toThrow(/disposed/);
        expect(() => child.child([])).toThrow(/disposed/);
        parent.dispose();
        expect(() => parent.child([])).toThrow(/disposed/);
    });

    test('same token can resolve independently across nested scopes', () => {
        const parent = new CarburetorScope();
        const token = carburetorToken(owner => ({owner}), 'cr2/independent-scope-token');
        const child = parent.child([token]);
        expect(child.get(token).owner).toBe(child);
        expect(parent.get(token).owner).toBe(parent);
    });

    test('factory cycle across a child and its parent is rejected', () => {
        const parent = new CarburetorScope();
        let child: CarburetorScope;
        let local: ICarburetorToken<object>;
        const shared = carburetorToken(() => child.get(local), 'cr2/cycle-parent');
        local = carburetorToken(() => parent.get(shared), 'cr2/cycle-local');
        child = parent.child([local]);
        expect(() => child.get(local)).toThrow(/cycle/);
    });
});
