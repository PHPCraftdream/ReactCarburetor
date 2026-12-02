import {ICarburetorSubscription} from "../Models/Store";
import {diagnostics} from "../Store/Diagnostics/DiagnosticsInstance";
import {storeLifecycle} from "../Store/Diagnostics/Internal/StoreLifecycle";
import {WILDCARD_PATH} from "../Store/Paths/WildcardPath";

/** Every write: built once, since subscribe copies the reads it is given. */
const EVERY_WRITE = {reads: new Set([WILDCARD_PATH])};

/**
 * Resolves on the next update of a carburetor or computed. Useful for throttled stores
 * and async resources, where an update does not arrive within the current tick.
 *
 * The timeout runs on wall time, also for a store on a test clock: it guards the test, it is
 * not part of the store's timeline. A store disposed while waiting, or already disposed, can
 * never update, so the promise rejects at once with `waitForUpdate: the store was disposed`; this
 * holds for a store of another copy of the package too (a CJS store waited on from ESM).
 *
 * The promise always settles: a source whose `unsubscribe` throws is reported as a teardown
 * failure and does not keep the promise pending.
 *
 * @param source - subscribed to every update; the subscription is dropped on resolve or timeout
 * @param timeout - milliseconds to wait before rejecting; defaults to 1000
 */
export const waitForUpdate = (source: ICarburetorSubscription, timeout: number = 1000): Promise<void> => {
    return new Promise<void>((resolve, reject) => {
        if (storeLifecycle.isDisposed(source)) {
            reject(new Error('waitForUpdate: the store was disposed'));
            return;
        }
        let id: string | undefined;
        let notifiedEarly = false;
        let finished = false;
        id = source.subscribe(
            () => {
                if (finished) return;
                // A source may notify while subscribe() is still running, before there is an id to
                // unsubscribe with and before the timer and the release below exist: note it, and
                // finish once the id is known.
                if (id === undefined) {
                    notifiedEarly = true;
                    return;
                }
                settle();
                resolve();
            },
            EVERY_WRITE
        );
        const subscription: string = id;
        // Isolated: whatever the source does when released, the promise below still settles.
        const unsubscribe = (): void => {
            try {
                source.unsubscribe(subscription);
            } catch (error: unknown) {
                diagnostics.reportFailure(error, 'teardown');
            }
        };
        if (notifiedEarly) {
            finished = true;
            unsubscribe();
            resolve();
            return;
        }
        const timer = setTimeout(() => {
            settle();
            reject(new Error('waitForUpdate: no update within ' + timeout + 'ms'));
        }, timeout);
        // Only a store disposes through storeLifecycle; for a computed this never runs.
        const release = storeLifecycle.onDispose(source, () => {
            settle();
            reject(new Error('waitForUpdate: the store was disposed'));
        });
        const settle = (): void => {
            finished = true;
            clearTimeout(timer);
            release();
            unsubscribe();
        };
    });
};
