import {rstest} from '@rstest/core';
import {diagnostics} from '@/Carburetor/Store/Diagnostics/DiagnosticsInstance';
import {UpdateBatch} from "@/Carburetor/Store/Transaction/UpdateBatch";
import {CARBURETOR_NOTIFY_WRITES} from "@/Carburetor/Store/Utils/Models";

describe('UpdateBatch', () => {
    test('collects nested writes and drains deferred events FIFO after flush', () => {
        const batch = new UpdateBatch();
        const order: string[] = [];
        const target = {[CARBURETOR_NOTIFY_WRITES]: rstest.fn(() => order.push('writes'))};
        batch.begin();
        batch.begin();
        expect(batch.isActive()).toBe(true);
        batch.add(target as never, new Set(['x']));
        batch.add(target as never, new Set(['y']));
        batch.enqueueAfterFlush(() => order.push('event-1'));
        batch.enqueueAfterFlush(() => order.push('event-2'));
        batch.end();
        expect(order).toEqual([]);
        batch.end();
        expect(target[CARBURETOR_NOTIFY_WRITES]).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['writes', 'event-1', 'event-2']);
        expect(target[CARBURETOR_NOTIFY_WRITES].mock.calls[0][0]).toEqual(new Set(['x', 'y']));
    });

    test('delivers listener-generated events FIFO across generations and nested transactions', () => {
        const batch = new UpdateBatch();
        const order: string[] = [];

        batch.begin();
        batch.enqueueAfterFlush(() => {
            order.push('a');
            batch.begin();
            batch.enqueueAfterFlush(() => {
                order.push('c');
                batch.enqueueAfterFlush(() => order.push('e'));
            });
            batch.end();
        });
        batch.enqueueAfterFlush(() => {
            order.push('b');
            batch.enqueueAfterFlush(() => order.push('d'));
        });
        batch.end();

        expect(order).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    test('delivers a finite event chain up to the generated round limit', () => {
        const batch = new UpdateBatch();
        let delivered = 0;
        const next = (): void => {
            if (++delivered < 1001) batch.enqueueAfterFlush(next);
        };

        batch.begin();
        batch.enqueueAfterFlush(next);
        batch.end();

        expect(delivered).toBe(1001);
    });

    test('does not count the width of the initial event batch against the round limit', () => {
        const batch = new UpdateBatch();
        const order: number[] = [];
        const initial = Array.from({length: 1002}, (_, index) => index);

        batch.begin();
        initial.forEach(index => batch.enqueueAfterFlush(() => order.push(index)));
        batch.end();

        expect(order).toEqual(initial);
    });

    test('reports event overflow once and discards the remainder before the next transaction', () => {
        const batch = new UpdateBatch();
        const handled: Array<[unknown, string]> = [];
        const wasEnabled = diagnostics.isEnabled();
        let delivered = 0;
        let late = 0;
        let nextTransaction = 0;
        const next = (): void => {
            if (++delivered < 1002) batch.enqueueAfterFlush(next);
        };

        diagnostics.setEnabled(false);
        diagnostics.setFailureHandler((error, source) => {
            handled.push([error, source]);
            batch.enqueueAfterFlush(() => { late++; });
        });
        try {
            batch.begin();
            batch.enqueueAfterFlush(next);
            batch.end();

            batch.begin();
            batch.enqueueAfterFlush(() => { nextTransaction++; });
            batch.end();
        } finally {
            diagnostics.setFailureHandler(undefined);
            diagnostics.setEnabled(wasEnabled);
        }

        expect(delivered).toBe(1001);
        expect(late).toBe(0);
        expect(nextTransaction).toBe(1);
        expect(batch.isActive()).toBe(false);
        expect(handled).toHaveLength(1);
        expect(handled[0][1]).toBe('transaction');
        expect((handled[0][0] as Error).message).toMatch(/exceeded 1000 generated event rounds/);
    });

    test.each(['writes', 'events'])('reports both original %s failures even when formatting or logging throws', lane => {
        const batch = new UpdateBatch();
        const unprintable: unknown = Object.create(null);
        const second = new Error('second failure');
        const handled: Array<[unknown, string]> = [];
        const reports: string[] = [];
        const wasEnabled = diagnostics.isEnabled();
        const original = console.error;
        let healthy = 0;
        const enqueue = (deliver: () => void): void => {
            if (lane === 'writes') {
                batch.add({[CARBURETOR_NOTIFY_WRITES]: deliver} as never, new Set(['x']));
            } else {
                batch.enqueueAfterFlush(deliver);
            }
        };

        diagnostics.setEnabled(true);
        diagnostics.setFailureHandler((error, source) => { handled.push([error, source]); });
        console.error = (message: string): never => {
            reports.push(message);
            throw new Error('report failed');
        };
        try {
            batch.begin();
            enqueue(() => { throw unprintable; });
            enqueue(() => { throw second; });
            enqueue(() => { healthy++; });
            expect(() => batch.end()).not.toThrow();
        } finally {
            console.error = original;
            diagnostics.setFailureHandler(undefined);
            diagnostics.setEnabled(wasEnabled);
        }

        expect(handled.map(([, source]) => source)).toEqual(['transaction', 'transaction']);
        expect(handled[0][0]).toBe(unprintable);
        expect(handled[1][0]).toBe(second);
        expect(reports).toHaveLength(2);
        expect(reports[0]).toContain('a value that cannot be printed');
        expect(reports[1]).toContain('second failure');
        expect(healthy).toBe(1);
    });
});
