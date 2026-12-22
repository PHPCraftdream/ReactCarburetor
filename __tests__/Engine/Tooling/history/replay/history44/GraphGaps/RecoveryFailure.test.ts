import {rstest} from '@rstest/core';
import {Carburetor, CarburetorHistory} from '@/Carburetor';

/** A store whose restore refuses, after which reading its version fails as well. */
class Failing extends Carburetor<{value: number}> {
    public refuses = false;
    private broken = false;

    public override restore(data: {value: number}): void {
        if (this.refuses) {
            this.broken = true;
            throw new Error('restore refused');
        }
        super.restore(data);
    }

    public override getVersion(): number {
        if (this.broken) {
            this.broken = false;
            throw new Error('version unavailable');
        }

        return super.getVersion();
    }

    public set(value: number): void {
        this.update(draft => { draft.value = value; });
    }
}

describe('undo and redo whose rollback check fails too', () => {
    const quietly = (scenario: () => void): void => {
        const complaints = rstest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            scenario();
        } finally {
            complaints.mockRestore();
        }
    };

    test('keep the replay\'s error and put the entry back', () => {
        const store = new Failing({value: 1});
        const history = new CarburetorHistory(store);

        store.set(2);
        quietly(() => {
            store.refuses = true;
            expect(() => history.undo()).toThrow('restore refused');
        });
        expect([history.canUndo(), history.canRedo()]).toEqual([true, false]);

        store.refuses = false;
        expect(history.undo()).toBe(true);
        expect(store.getData().value).toBe(1);

        quietly(() => {
            store.refuses = true;
            expect(() => history.redo()).toThrow('restore refused');
        });
        expect([history.canUndo(), history.canRedo()]).toEqual([false, true]);
        history.disconnect();
    });
});
