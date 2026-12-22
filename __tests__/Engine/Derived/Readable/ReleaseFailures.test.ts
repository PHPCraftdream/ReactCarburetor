import {rstest} from '@rstest/core';
import {Carburetor, computed, diagnostics} from '@/Carburetor';

/** A store that can refuse to end a registration after ending it. */
class Refusing extends Carburetor<{value: number}> {
    public readonly registered = new Set<string>();
    public refuses = false;

    public subscribe(callback: () => void, options: {id?: string} = {}): string {
        const id = super.subscribe(callback, options);
        this.registered.add(id);

        return id;
    }

    public unsubscribe(id: string): void {
        super.unsubscribe(id);
        this.registered.delete(id);
        if (this.refuses) throw new Error('unsubscribe refused');
    }

    public set(value: number): void {
        this.update(draft => { draft.value = value; });
    }
}

describe('a computed whose source refuses to let go', () => {
    test('releases its other sources when the last subscriber leaves, then throws', () => {
        const [first, second, third] = [1, 2, 3].map(value => new Refusing({value}));
        const total = computed(read => read(first).value + read(second).value + read(third).value);
        const id = total.subscribe(() => {});

        first.refuses = true;

        expect(() => total.unsubscribe(id)).toThrow('unsubscribe refused');
        expect([second.registered.size, third.registered.size]).toEqual([0, 0]);
    });

    test('a source it stops reading is reported, and the new value stands', () => {
        const flag = new Refusing({value: 1});
        const left = new Refusing({value: 10});
        const right = new Refusing({value: 20});
        const chosen = computed(read => read(flag).value === 1 ? read(left).value : read(right).value);
        const seen: number[] = [];
        const failures: unknown[] = [];
        const complaints = rstest.spyOn(console, 'error').mockImplementation(() => undefined);
        const id = chosen.subscribe(() => { seen.push(chosen.get()); });

        diagnostics.setFailureHandler(error => { failures.push(error); });
        try {
            left.refuses = true;
            flag.set(2);
        } finally {
            diagnostics.setFailureHandler(undefined);
            complaints.mockRestore();
        }

        expect(seen).toEqual([20]);
        expect(failures).toEqual([expect.objectContaining({message: 'unsubscribe refused'})]);

        right.set(30);
        expect(chosen.get()).toBe(30);
        chosen.unsubscribe(id);
        expect([flag.registered.size, left.registered.size, right.registered.size]).toEqual([0, 0, 0]);
    });
});
