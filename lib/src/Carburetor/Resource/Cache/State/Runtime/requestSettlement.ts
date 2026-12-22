import {createCacheSupersededError} from '../../../Slot/createCacheSupersededError';
import {isCacheSupersededError} from '../../Reader/isCacheSupersededError';
import {ICacheHandle, ICacheRequest} from './Models';

const noop = (): void => undefined;

/**
 * Every way a cache request's promise ends. A cancellation names the promise it cancels, and the automatic
 * readers check that it is theirs, so only this module makes one.
 */
export const requestSettlement = {
    /** Opens the promise a request hands out. */
    open: (): ICacheHandle => {
        let resolve: ICacheHandle['resolve'] = noop;
        let reject: ICacheHandle['reject'] = noop;
        const promise = new Promise<void>((done, failed) => {
            resolve = done;
            reject = failed;
        });

        return {promise, resolve, reject};
    },

    /**
     * Rejects with a failure the caller learns of another way too, so the promise needs no handler of its own.
     *
     * @param handle - the request's promise.
     * @param error - the failure.
     */
    fail: (handle: ICacheHandle, error: unknown): void => {
        void handle.promise.catch(noop);
        handle.reject(error);
    },

    /**
     * Rejects with the cache's own cancellation: the request was superseded before its loader started.
     *
     * @param source - the cache.
     * @param handle - the request's promise.
     */
    supersede: (source: object, handle: ICacheHandle): void => {
        handle.reject(createCacheSupersededError(source, handle.promise));
    },

    /**
     * Hands a replaced request's awaiters the successor's outcome.
     *
     * @param source - the cache.
     * @param old - the replaced request.
     * @param successor - the promise its awaiters now observe.
     */
    adopt: (source: object, old: ICacheRequest, successor: Promise<void>): void => {
        void old.promise.catch(noop);
        old.resolve(successor.catch((error: unknown) => {
            // The successor's cancellation names the successor: for these awaiters it has to name their own.
            throw isCacheSupersededError(error, source, successor)
                ? createCacheSupersededError(source, old.promise)
                : error;
        }));
    },

    /**
     * Lets the awaiters of a cancelled request go a microtask later: when the request is still publishing its
     * own Pending state, its superseded rejection has to land first. A settled promise ignores this.
     *
     * @param request - the cancelled request.
     */
    release: (request: ICacheRequest): void => {
        void Promise.resolve().then(() => request.resolve());
    },
};
