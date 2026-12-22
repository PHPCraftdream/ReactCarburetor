import {R} from "../../Store/Diagnostics/Internal/ResourceSymbols";
import {storeLifecycle} from "../../Store/Diagnostics/Internal/StoreLifecycle";
import {EResourceStatus} from "../../Models/Enums/EResourceStatus";
import {TReadonly} from "../../Models/Base";
import {
    IResourceCacheData,
    IResourceCacheOptions,
    IResourceEntry,
    TResourceArgs,
    TResourceLoader,
} from "../../Models/Resource";
import {describeError} from "../Status/describeError";
import {dropEventArgs} from "../Slot/dropEventArgs";
import {createCacheSupersededError} from "../Slot/createCacheSupersededError";
import {isCacheSupersededError} from "./Reader/isCacheSupersededError";
import {reportRecoveryFailure} from "../../Store/Diagnostics/Failures/reportRecoveryFailure";
import {getInitialCacheEntry} from "./State/getInitialCacheEntry";
import {prepareCacheRequest} from "./State/prepareCacheRequest";
import {entryCopies} from "./State/Mutation/entryCopies";
import {ICacheRequest, ICacheRuntime} from "./State/Runtime/Models";
import {ResourceCacheState} from "./State/Runtime/ResourceCacheState";
import {trimCacheRuntime} from "./State/Runtime/Registry";
import {writableEntry} from "./State/Mutation/writableEntry";
import {applyResourceStatus} from "../Status/applyResourceStatus";

const noop = (): void => undefined;

/** Owns cache load, settlement, and Suspense transitions. */
export abstract class ResourceCacheLifecycle<T, TArgs extends TResourceArgs> extends ResourceCacheState<T, TArgs> {
    /** Initializes the loader and cache options for the lifecycle.
     *
     * @param loader - the resource loader driving entries.
     * @param options - cache behavior options.
     */
    protected constructor(loader: TResourceLoader<T, TArgs>, options: IResourceCacheOptions<TArgs> = {}) {
        super(loader, options);
        this.load = this.load.bind(this);
        this.refresh = this.refresh.bind(this);
    }

    /** Load an entry unless its current value is fresh.
     *
     * @param args - loader arguments; stray event arguments are dropped.
     */
    public load(...args: TArgs): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        return this.runLoad(dropEventArgs(args));
    }

    /** Request an entry even when its current value is fresh; always restarts.
     *
     * @param args - loader arguments; stray event arguments are dropped.
     */
    public refresh(...args: TArgs): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        return this.runRefresh(dropEventArgs(args));
    }

    /** Load an entry unless its current value is fresh (the bound `load` body). */
    private runLoad(args: TArgs): Promise<void> {
        let key: string;
        try {
            key = this[R.keyOf](args);
        } catch (error: unknown) {
            return Promise.reject(error);
        }
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const entry = this.data.entries[key];
        this[R.touch](key);
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        if (entry && entry.status === EResourceStatus.Success && !this[R.isStale](entry)) {
            return Promise.resolve();
        }
        return this[R.fetch](key, args);
    }

    /** Request an entry even when its current value is fresh; always restarts (the bound `refresh` body). */
    private runRefresh(args: TArgs): Promise<void> {
        let key: string;
        try {
            key = this[R.keyOf](args);
        } catch (error: unknown) {
            return Promise.reject(error);
        }
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        this[R.touch](key);
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        return this[R.fetch](key, args, false, true);
    }

    /** Install an answer the caller already has, such as what a successful save returned.
     *
     * The entry becomes a fresh Success: its age starts now, and an earlier failure or invalidation
     * is over. A request in flight for the key was started before this answer, so it is cancelled,
     * its late result is ignored, and its awaiters resolve.
     *
     * @param args - loader arguments identifying the entry, as an array.
     * @param data - the answer, stored as is, a function included.
     */
    public setAnswer(args: TArgs, data: T): void {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const key = this[R.keyOf](args);
        // The key function is the caller's code and may dispose the cache.
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        this[R.installAnswer](key, data);
    }

    /** Build the next answer from the current one and install it as `setAnswer` does.
     *
     * @param args - loader arguments identifying the entry, as an array.
     * @param update - gets the current answer, `undefined` when the entry has none, and returns the
     * next one; `undefined` leaves the entry and its request alone.
     */
    public updateAnswer(
        args: TArgs, update: (previous: TReadonly<T> | undefined) => T | TReadonly<T> | undefined
    ): void {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const key = this[R.keyOf](args);
        // The key function and the update are the caller's code: either may dispose the cache.
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const data = update(this.data.entries[key]?.data as TReadonly<T> | undefined);
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        if (data !== undefined) this[R.installAnswer](key, data as T);
    }

    /** Publish one answer as a fresh Success and end the request it supersedes.
     *
     * @param key - encoded cache key.
     * @param data - the answer.
     */
    private [R.installAnswer](key: string, data: T): void {
        this[R.touch](key);
        const entry = this.data.entries[key];
        const prepared = prepareCacheRequest(this.data, key, entry);
        const next: IResourceEntry<T> = {...getInitialCacheEntry<T>(), data, updatedAt: storeLifecycle.now(this)};
        applyResourceStatus(next, EResourceStatus.Success);

        // Detached before the publication, so nobody sees the cancelled request's Idle in between.
        const runtime = this[R.runtimeFor](key);
        const request = runtime?.request;
        if (runtime) {
            runtime.request = undefined;
            runtime.answer = undefined;
        }
        if (this[R.isRetentionFree](key)) this[R.eviction].release();

        try {
            if (prepared) {
                prepared.entries[key] = next;
                this[R.installState](prepared, {origin: 'operational', owner: {}, representation: 'owned-operational'});
            } else {
                try {
                    this.draft.entries[key] = next;
                    // Counted once it is there: a write that fails adds nothing.
                    if (!entry) this[R.eviction].create();
                } finally {
                    this.emitUpdate();
                }
            }
        } finally {
            if (runtime) this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
            if (request) {
                request.controller.abort();
                // Deferred the way clear() defers it: when the request is still publishing its own
                // Pending state, its superseded rejection has to land first.
                void Promise.resolve().then(() => request.resolve());
            }
        }
        if (!storeLifecycle.isDisposed(this)) this[R.evict]();
    }

    /** Return a ready value or throw its pending request or raw failure.
     *
     * @param args - arguments identifying the cache key.
     */
    public suspend(...args: TArgs): T {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const key = this[R.keyOf](args);
        // The key function is the caller's code and may dispose the cache: a fresh entry must not
        // be served from a disposed one, the way load() already refuses to.
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const entry = this.data.entries[key];
        this[R.touch](key);
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        if (entry && entry.status === EResourceStatus.Success) {
            if (this[R.isStale](entry) && !entry.failed && !this[R.hasRequest](key)) {
                void this[R.fetch](key, args, true).catch(noop);
            }
            return entry.data as T;
        }
        if (entry && entry.status === EResourceStatus.Error) {
            if (entry.invalidated && !entry.failed) throw this[R.fetch](key, args, true);
            const runtime = this[R.runtimeFor](key);
            const answer = runtime?.answer;
            if (answer && answer.entry !== entry) {
                runtime.answer = undefined;
                this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
            }
            const failure = answer?.entry === entry ? answer.failure : undefined;
            throw failure ? failure.value : new Error(entry.error || 'Carburetor: resource failed');
        }
        throw this[R.runtimeRecords]?.get(key)?.request?.promise || this[R.fetch](key, args, true);
    }

    /** Start or reuse a request for a cache entry.
     *
     * @param key - encoded cache key.
     * @param args - loader arguments for the key.
     * @param deferNotification - defer Pending subscribers when called by suspend.
     * @param force - restart (abort and replace) any known in-flight request for the key.
     */
    public [R.fetch](
        key: string, args: TArgs, deferNotification: boolean = false, force: boolean = false,
    ): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const known = this[R.runtimeRecords]?.get(key)?.request;
        if (known && !force) return known.promise;
        const superseded = known;

        let entry = this.data.entries[key];
        // Prepared before the previous request is cancelled: a state that cannot be copied leaves it running.
        let prepared = prepareCacheRequest(this.data, key, entry);
        const runtime = this[R.runtimeFor](key, true) as ICacheRuntime<T>;
        const controller = new AbortController();
        let resolveRequest: (value: void | PromiseLike<void>) => void = noop;
        let rejectRequest: (error: unknown) => void = noop;
        const promise = new Promise<void>((resolve, reject) => {
            resolveRequest = resolve;
            rejectRequest = reject;
        });
        const request: ICacheRequest = {
            controller,
            promise,
            generation: ++runtime.generation,
            invalidationEpoch: runtime.invalidationEpoch,
            retryingFailure: !!entry && (
                entry.status === EResourceStatus.Error || entry.failed || entry.error !== undefined ||
                runtime.answer?.failure !== undefined
            ),
            resolve: resolveRequest,
        };
        runtime.request = request;
        // Any reentrant start from an abort listener then joins this already-registered request.
        superseded?.controller.abort();
        if (storeLifecycle.isDisposed(this)) {
            // As the single-slot resource does: whoever waited for the cancelled request is let go.
            if (superseded) this[R.adopt](superseded, Promise.resolve());
            runtime.request = undefined;
            void promise.catch(noop);
            rejectRequest(new Error('Carburetor: store has been disposed'));
            return promise;
        }
        // From here on every way out settles this request, so its predecessor's awaiters are handed to it now:
        // a loader may ignore the abort signal and never settle on its own.
        if (superseded) this[R.adopt](superseded, promise);
        // An abort listener may have taken the key over: answered, forgot, aborted or restarted it. What it
        // did stands, and this request is superseded before its loader started.
        if (!this[R.isCurrent](key, request)) {
            rejectRequest(createCacheSupersededError(this, promise));
            return promise;
        }
        // The listeners may still have written to the cache, this entry or another: what was read and copied
        // before they ran is stale.
        if (superseded) {
            try {
                entry = this.data.entries[key];
                prepared = prepareCacheRequest(this.data, key, entry);
            } catch (error: unknown) {
                void promise.catch(noop);
                rejectRequest(error);
                try {
                    this[R.abortKey](key);
                } catch (recovery: unknown) {
                    // A state that cannot be copied may not be writable either; the preparation failure stays.
                    reportRecoveryFailure(recovery, 'settlement');
                }
                throw error;
            }
        }
        const written = prepared ? prepared.entries[key] : entry;
        const priorStatus = entry?.status;
        const priorError = entry?.error;
        try {
            this[R.markLoading](key, deferNotification, entry, prepared, request);
            if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
            if (this[R.isCurrent](key, request)) this[R.evict](deferNotification);
        } catch (error: unknown) {
            if (this[R.isCurrent](key, request)) {
                runtime.request = undefined;
                controller.abort();
                if (!this[R.hasRequest](key)) {
                    try {
                        // Undo this request's own write only: a subscriber may have written to the cache while
                        // the Pending state was published, and that stays.
                        const current = this.data.entries[key];
                        if (!entry) {
                            if (current?.status === EResourceStatus.Pending) this[R.removeEntries]([key], false);
                        } else if (current && entryCopies.holdSame(current, written as IResourceEntry<T>)) {
                            try {
                                // No request is left for the key, so the entry claims none: a cancelled
                                // predecessor's Pending becomes Idle.
                                const restored = writableEntry(this.data, this.draft, key, current);
                                applyResourceStatus(restored(), priorStatus === EResourceStatus.Pending
                                    ? EResourceStatus.Idle : priorStatus as EResourceStatus);
                                restored().error = priorError;
                                restored().refreshing = false;
                            } finally {
                                this.emitUpdate();
                            }
                        }
                    } catch (recovery: unknown) {
                        // The publication failure stays the request's rejection.
                        reportRecoveryFailure(recovery, 'settlement');
                    }
                }
                this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
            }
            void promise.catch(noop);
            rejectRequest(error);
            throw error;
        }

        if (!this[R.isCurrent](key, request)) {
            rejectRequest(createCacheSupersededError(this, promise));
            return promise;
        }
        let answer: Promise<T>;
        try {
            // The union loader type is not directly callable; the runtime always passes the signal.
            answer = (this[R.loader] as (...a: unknown[]) => Promise<T>)(...args, controller.signal);
        } catch (error: unknown) {
            answer = Promise.reject(error);
        }
        void answer.then(
            (data: T) => this[R.settleSuccess](key, request, data),
            (error: unknown) => this[R.settleFailure](key, request, error)
        ).then(resolveRequest, rejectRequest);
        return promise;
    }

    /** A replaced request's awaiters observe the successor's outcome.
     *
     * @param old - the request that was replaced and is resolving its awaiters through us.
     * @param successor - the replacement request's promise the old awaiters now observe.
     */
    public [R.adopt](old: ICacheRequest, successor: Promise<void>): void {
        void old.promise.catch(noop);
        old.resolve(successor.catch((error: unknown) => {
            // A cancellation names the request it cancelled, and the automatic readers check that it is theirs:
            // for the awaiters of the replaced request it has to name the replaced one.
            throw isCacheSupersededError(error, this, successor)
                ? createCacheSupersededError(this, old.promise)
                : error;
        }));
    }

    /** Publish a joinable request with capabilities for eventual settlement.
     *
     * @param key - encoded cache key.
     * @param deferNotification - defer ordinary subscribers when called by suspend.
     * @param entry - the previous answer, if present.
     * @param prepared - writable operational replacement, if required.
     * @param request - the already-registered request owner.
     */
    public [R.markLoading](
        key: string, deferNotification: boolean, entry: IResourceEntry<T> | undefined,
        prepared: IResourceCacheData<T> | undefined, request: ICacheRequest
    ): void {
        if (prepared) {
            this[R.installState](prepared, {
                origin: 'operational',
                owner: request,
                representation: 'owned-operational',
                publication: deferNotification ? 'deferred' : 'sync',
            });
            return;
        }
        const draft = this.draft;
        if (!entry) {
            const next: IResourceEntry<T> = {...getInitialCacheEntry<T>()};
            applyResourceStatus(next, EResourceStatus.Pending);
            draft.entries[key] = next;
            this[R.eviction].create();
        } else if (entry.status !== EResourceStatus.Success) {
            const current = writableEntry(this.data, draft, key, entry);
            applyResourceStatus(current(), EResourceStatus.Pending);
            current().error = undefined;
        } else {
            draft.entries[key].refreshing = true;
        }
        if (deferNotification) this.emitSoon();
        else this.emitUpdate();
    }

    /** Check whether this exact request still owns the entry.
     *
     * @param key - encoded cache key.
     * @param request - request owner to compare.
     */
    public [R.isCurrent](key: string, request: ICacheRequest): boolean {
        const runtime = this[R.runtimeFor](key);
        return runtime?.request === request && runtime.generation === request.generation
            && !request.controller.signal.aborted;
    }

    /** Store the successful value from the current request.
     *
     * @param key - encoded cache key.
     * @param request - request owner reporting the value.
     * @param data - loader value adopted verbatim.
     */
    public [R.settleSuccess](key: string, request: ICacheRequest, data: T): void {
        if (!this[R.isCurrent](key, request)) return;
        const runtime = this[R.runtimeFor](key) as ICacheRuntime<T>;
        runtime.request = undefined;
        const entry = this.data.entries[key];
        if (!entry) {
            runtime.answer = undefined;
            this[R.eviction].lastUsed.delete(key);
            this[R.viewCache].delete(key);
            if (this[R.resolution]?.key === key) this[R.resolution] = undefined;
            this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
            return;
        }
        const invalidated = request.invalidationEpoch !== runtime.invalidationEpoch;
        runtime.answer = undefined;
        if (this[R.isRetentionFree](key)) this[R.eviction].release();
        try {
            const current = writableEntry(this.data, this.draft, key, entry);
            applyResourceStatus(current(), EResourceStatus.Success);
            current().data = data;
            current().error = undefined;
            current().updatedAt = storeLifecycle.now(this);
            current().refreshing = false;
            current().invalidated = invalidated;
            current().failed = false;
        } finally {
            this.emitUpdate();
        }
        this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
        this[R.evict]();
    }

    /** Store the raw failure owner and its serializable description.
     *
     * @param key - encoded cache key.
     * @param request - request owner reporting the failure.
     * @param error - raw rejected value, including undefined.
     */
    public [R.settleFailure](key: string, request: ICacheRequest, error: unknown): void {
        if (!this[R.isCurrent](key, request)) return;
        const runtime = this[R.runtimeFor](key) as ICacheRuntime<T>;
        runtime.request = undefined;
        let message: string;
        let thrown: {error: unknown} | undefined;
        try {
            message = describeError(error);
        } catch (descriptionError: unknown) {
            message = 'Carburetor: resource failed';
            thrown = {error: descriptionError};
        }
        if (this[R.runtimeFor](key) !== runtime || runtime.generation !== request.generation
            || runtime.request !== undefined || request.controller.signal.aborted) {
            if (thrown) throw thrown.error;
            return;
        }
        const entry = this.data.entries[key];
        if (!entry) {
            runtime.answer = undefined;
            this[R.eviction].lastUsed.delete(key);
            this[R.viewCache].delete(key);
            if (this[R.resolution]?.key === key) this[R.resolution] = undefined;
            this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
            if (thrown) throw thrown.error;
            return;
        }
        if (this[R.isRetentionFree](key)) this[R.eviction].release();
        const hasData = entry.status === EResourceStatus.Success || entry.data !== undefined;
        const status = hasData ? entry.status : EResourceStatus.Error;
        runtime.answer = {key, entry, failure: {value: error, message, status}};
        const invalidated = request.invalidationEpoch !== runtime.invalidationEpoch;
        try {
            const current = writableEntry(this.data, this.draft, key, entry);
            current().error = message;
            current().refreshing = false;
            current().failed = !invalidated;
            if (!hasData) applyResourceStatus(current(), EResourceStatus.Error);
        } finally {
            this.emitUpdate();
        }
        this[R.evict]();
        if (thrown) throw thrown.error;
    }
}
