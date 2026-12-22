import {TDisposer, TEffectCleanup, TReadonly, TStoreEffect} from "../Models/Base";
import {IComputed} from "../Models/Derived";
import {ICarburetor, TSelector} from "../Models/Store";
import {IStoreEffect} from "../Models/Tooling";
import {watchComputed} from "../Derived/watchComputed";
import {watchSelection} from "../Store/Tracking/Observation/watchSelection";
import {reportDeliveryFailure} from "../Store/Diagnostics/Failures/reportDeliveryFailure";
import {diagnostics} from "../Store/Diagnostics/DiagnosticsInstance";

/** Runs one effect may chain by changing the store it follows before the rest are dropped. */
const MAX_CHAINED_RUNS = 1000;

/** A started subscription: its disposer and, when it is known, the value it began with. */
interface IStarted<V> {
    stop: TDisposer;
    initial?: {value: V} | undefined;
}

/**
 * Runs a store effect now and after every change, each run after the previous run's cleanup.
 *
 * The subscription is made before the first run, so a change the effect itself causes is seen.
 * If the first run throws, the subscription and any cleanup are disposed before the error leaves.
 * The returned disposer stops the subscription and then runs the last run's cleanup.
 *
 * A change made while an effect runs is held until that effect has returned: its cleanup is only
 * known then, and the next run must come after it.
 *
 * @param subscribe - starts watching; its callback gets the new and the previous value
 * @param current - the value right now, read once the subscription exists; used when `subscribe`
 * did not report the value it began with
 * @param effect - the store effect to run
 */
const follow = <V>(
    subscribe: (onChange: (next: V, previous: V) => void) => IStarted<V>,
    current: () => V,
    effect: TStoreEffect<V>
): TDisposer => {
    let cleanup: TEffectCleanup | undefined;
    let running = false;
    let stopped = false;
    let overflowed = false;
    const queued: Array<{value: V; previous: V | undefined}> = [];
    // A cleanup that throws does not cost the new value its run: the effect still runs, and the
    // first error is rethrown once both are done, so it is reported like any subscriber failure.
    const step = (value: V, previous: V | undefined): void => {
        const prior = cleanup;
        cleanup = undefined;
        let failure: {error: unknown} | undefined;
        try {
            prior?.();
        } catch (error: unknown) {
            failure = {error};
        }
        try {
            const result = effect(value, previous);
            if (typeof result === 'function') {
                if (stopped) result();
                else cleanup = result;
            }
        } catch (error: unknown) {
            failure ??= {error};
        }
        if (failure !== undefined) throw failure.error;
    };
    const run = (value: V, previous: V | undefined): void => {
        if (stopped) return;
        if (running) {
            // Keep processed entries until the drain ends, so length counts the whole chain.
            if (queued.length < MAX_CHAINED_RUNS) queued.push({value, previous});
            else overflowed = true;
            return;
        }
        let failure: {error: unknown} | undefined;
        running = true;
        try {
            try {
                step(value, previous);
            } catch (error: unknown) {
                failure = {error};
            }
            // Runs caused by the effects themselves, in order. Their failures are isolated as the
            // engine isolates a subscriber's: reported, not thrown at whoever made the change.
            for (let index = 0; index < queued.length && !stopped; index++) {
                try {
                    step(queued[index].value, queued[index].previous);
                } catch (error: unknown) {
                    reportDeliveryFailure(error);
                }
            }
            if (overflowed && !stopped) {
                reportDeliveryFailure(new Error(
                    'storeEffect: the effect keeps changing the store it follows; the runs after '
                    + MAX_CHAINED_RUNS + ' chained ones were dropped'
                ));
            }
        } finally {
            queued.length = 0;
            overflowed = false;
            running = false;
        }
        if (failure !== undefined) throw failure.error;
    };
    const {stop, initial} = subscribe(run);
    const dispose = (): void => {
        if (stopped) return;
        stopped = true;
        try {
            stop();
        } finally {
            const prior = cleanup;
            cleanup = undefined;
            prior?.();
        }
    };

    try {
        run(initial === undefined ? current() : initial.value, undefined);
    } catch (error: unknown) {
        try {
            dispose();
        } catch (teardown: unknown) {
            diagnostics.reportFailure(teardown, 'teardown');
        }
        throw error;
    }

    return dispose;
};

/**
 * An effect that follows store data, outside a component: `useStoreEffect` without React.
 *
 * The effect runs at once with the current value, then after every change with the new value and
 * the previous one; a run's returned cleanup runs before the next run, and a cleanup that throws
 * still lets that run happen (the cleanup's error is reported afterwards). The returned disposer stops
 * following and runs the last cleanup. Unlike `watch`, which calls back only on a change, it also
 * runs for the value as it is now.
 *
 * @param source - the store, or the computed
 * @param selectOrEffect - the selector for a store, the effect for a computed
 * @param effect - the effect for a store; absent for a computed
 */
export const storeEffect: IStoreEffect = (
    source: Pick<ICarburetor<unknown>, 'getData' | 'watch'> | IComputed<unknown>,
    selectOrEffect: TSelector<unknown, unknown> | TStoreEffect<unknown>,
    effect?: TStoreEffect<unknown>
): TDisposer => {
    if (effect === undefined) {
        const computed = source as IComputed<unknown>;

        return follow(
            (onChange) => ({stop: watchComputed(computed, onChange)}),
            () => computed.get(),
            selectOrEffect as TStoreEffect<unknown>
        );
    }

    const store = source as Pick<ICarburetor<unknown>, 'getData' | 'watch'>;
    const select = selectOrEffect as TSelector<unknown, unknown>;

    // The watch already ran the selector and holds its detached result: the first run takes that
    // value, as a later run takes the one the watch delivers, instead of selecting a second time.
    return follow<TReadonly<unknown>>(
        (onChange) => watchSelection.withInitial<unknown>(select, onChange, () => store.watch(select, onChange)),
        () => select(store.getData() as TReadonly<unknown>) as TReadonly<unknown>,
        effect as TStoreEffect<TReadonly<unknown>>
    );
};
