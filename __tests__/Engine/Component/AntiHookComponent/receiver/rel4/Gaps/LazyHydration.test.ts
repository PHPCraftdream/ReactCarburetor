import {Carburetor, carburetorToken} from '@/Carburetor';
import {CarburetorScope} from '@/Carburetor/Component/Scope/CarburetorScope';

/** A store that counts restores and may run something while one is applied. */
class Counted extends Carburetor<{value: number}> {
    public restores = 0;
    public onRestore: (() => void) | undefined;

    public override fromJSON(value: unknown): void {
        this.restores++;
        super.fromJSON(value);
        this.onRestore?.();
    }
}

/** Shows which payloads the scope still holds. */
class ProbedScope extends CarburetorScope {
    public pending(): string[] {
        return Object.keys(this.lazyHydration ?? {});
    }
}

const first = carburetorToken(() => new Counted({value: 0}), 'lazy-hydration/first');
const second = carburetorToken(() => new Counted({value: 0}), 'lazy-hydration/second');

describe('a token-less hydrate() over an instance whose restore creates another', () => {
    test.each([
        ['first, then second', {[first.id]: {value: 1}, [second.id]: {value: 2}}],
        ['second, then first', {[second.id]: {value: 2}, [first.id]: {value: 1}}],
    ])('restores it once: %s', (_order, payload) => {
        const scope = new ProbedScope();
        const outer = scope.get(first);

        outer.onRestore = () => {
            const inner = scope.get(second);
            // What the outer restore makes of the dependency it asked for must survive.
            inner.setData({value: inner.getData().value + 10});
        };
        scope.hydrate(payload);

        const inner = scope.get(second);

        expect(inner.restores).toBe(1);
        expect(inner.getData().value).toBe(12);
        expect(scope.pending()).toEqual([]);
    });
});

describe('the pending payload of a lazy hydration', () => {
    test('is let go once restored, and kept while the restore fails', () => {
        const scope = new ProbedScope();
        let failures = 1;
        const flaky = carburetorToken(() => {
            const store = new Counted({value: 0});
            store.onRestore = () => {
                if (failures-- > 0) throw new Error('restore failed');
            };

            return store;
        }, 'lazy-hydration/flaky');

        scope.hydrate({[first.id]: {value: 1}, [flaky.id]: {value: 3}});
        expect(scope.get(first).getData().value).toBe(1);
        expect(scope.pending()).toEqual([flaky.id]);

        expect(() => scope.get(flaky)).toThrow('restore failed');
        expect(scope.pending()).toEqual([flaky.id]);
        expect(scope.get(flaky).getData().value).toBe(3);
        expect(scope.pending()).toEqual([]);
    });

    test('does not outlive the scope', () => {
        const scope = new ProbedScope();

        scope.hydrate({[first.id]: {value: 1}});
        scope.dispose();

        expect(scope.pending()).toEqual([]);
    });
});
