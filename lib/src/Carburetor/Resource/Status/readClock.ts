import {storeLifecycle} from '../../Store/Diagnostics/Internal/StoreLifecycle';

/** Reads the store's time for a settlement. The clock is the caller's: it may throw, and a settlement that
 * let it would leave its request in flight.
 *
 * @param store - the store being settled.
 */
export const readClock = (store: object): {failed: false; now: number} | {failed: true; error: unknown} => {
    try {
        return {failed: false, now: storeLifecycle.now(store)};
    } catch (error: unknown) {
        return {failed: true, error};
    }
};
