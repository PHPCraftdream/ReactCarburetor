import {R} from "../../../../Store/Diagnostics/Internal/ResourceSymbols";
import {S} from "../../../../Store/Diagnostics/Internal/StoreIdentity";
import {getInitialCacheEntry} from '../getInitialCacheEntry';
import {PATH_SEPARATOR} from '../../../../Store/Paths/PathSeparator';
import {EResourceStatus} from "../../../../Models/Enums/EResourceStatus";
import {
    IResourceCacheData,
    IResourceCacheOptions,
    IResourceEntry,
    IResourceResolution,
    IResourceView,
    TResourceArgs,
    TResourceLoader,
} from "../../../../Models/Resource";
import {TReadonly, TSubscriber} from "../../../../Models/Base";
import {ISubscribeOptions} from "../../../../Models/Store";
import {IStateInstallation, IStateRestoreClaim, STATE_PUBLIC_REPLACEMENT} from "../../../../Models/Paths";
import {Carburetor} from "../../../../Store/Carburetor";
import {storeLifecycle} from "../../../../Store/Diagnostics/Internal/StoreLifecycle";
import {joinPath} from "../../../../Store/Paths/joinPath";
import {applyResourceStatus} from "../../../Status/applyResourceStatus";
import {buildCacheRestore} from "../buildCacheRestore";
import {entryCopies} from "../Mutation/entryCopies";
import {writableEntry} from "../Mutation/writableEntry";
import {removeCacheEntries} from "../Mutation/removeCacheEntries";
import {prepareCacheInvalidation} from "../Mutation/prepareCacheInvalidation";
import {applyCacheInvalidation} from "../Mutation/applyCacheInvalidation";
import {selectCacheKeys} from "../Mutation/selectCacheKeys";
import {EvictionLedger} from "../../EvictionLedger";
import {DEFAULT_MAX_ENTRIES, DEFAULT_TTL, ICacheRequest, ICacheRuntime} from "./Models";
import {trimCacheRuntime} from "./Registry";
import {requestSettlement} from "./requestSettlement";

/** The prefix of every entry path, built once rather than per checked read. */
const ENTRIES_PREFIX = 'entries' + PATH_SEPARATOR;

const abortCacheRequest = (request: ICacheRequest): void => request.controller.abort();

/** The field names of an untouched entry, built once: `subscribe` only asks whether a field is one. */
const DEFAULT_ENTRY_FIELDS: object = getInitialCacheEntry<unknown>();

/** Whether an entry holds nothing but what a first request's Pending publication puts there. */
const isDefaultPending = (entry: IResourceEntry<unknown> | undefined): boolean =>
    entry === undefined || (entry.status === EResourceStatus.Pending && entry.data === undefined &&
        entry.error === undefined && entry.updatedAt === undefined &&
        !entry.refreshing && !entry.invalidated && !entry.failed);

/** Owns cache root installation, cancellation, invalidation and eviction. */
export abstract class ResourceCacheState<T, TArgs extends TResourceArgs> extends Carburetor<IResourceCacheData<T>> {
    /** Loader retained independently of subclass names. */
    public [R.loader]!: TResourceLoader<T, TArgs>;
    /** Changes when an abort listener starts a newer restore or replacement. */
    private [R.restoreGeneration]: number = 0;
    /** Bumped when entries may vanish: tells a removal from a not-yet-created entry. */
    private [R.removalEpoch]: number = 0;
    /** Defers ordinary delivery until a bulk request/removal operation closes. */
    private [R.bulkDepth]: number = 0;
    /** Age limit after which successful entries need refresh. */
    public [R.ttl]!: number;
    /** Maximum count of unretained entries. */
    public [R.maxEntries]!: number;
    /** Lazy per-key request and raw-answer ownership. */
    public [R.runtimeRecords]: Map<string, ICacheRuntime<T>> | undefined;
    /** Stable caller-facing views for unchanged entries. */
    public [R.viewCache]: Map<string, IResourceView<T>> = new Map<string, IResourceView<T>>();
    /** Lazy most-recent resolution, released with its authoritative entry. */
    public [R.resolution]: IResourceResolution<T> | undefined;
    /** Entry count, LRU order, and eviction hysteresis. */
    public [R.eviction]: EvictionLedger = new EvictionLedger();

    /** Resolve arguments to their encoded cache key.
     *
     * @param args - arguments serialized for key lookup.
     */
    public abstract [R.keyOf](args: TArgs): string;

    /** Configure the loader and cache limits.
     *
     * @param loader - resource producer.
     * @param options - TTL, entry and primitive key capacities, and update scheduler.
     */
    protected constructor(loader: TResourceLoader<T, TArgs>, options: IResourceCacheOptions<TArgs> = {}) {
        super({entries: {}}, options.scheduler);
        this[R.loader] = loader;
        this[R.ttl] = options.ttl === undefined ? DEFAULT_TTL : options.ttl;
        this[R.maxEntries] = options.maxEntries === undefined ? DEFAULT_MAX_ENTRIES : options.maxEntries;
        // Bound to its instance, so an event handler may adopt it (D2).
        this.clear = this.clear.bind(this);
    }

    /** Lazily obtains the coherent request/answer record for a key.
     *
     * @param key - encoded cache key.
     * @param create - allocate a record when starting a request.
     */
    public [R.runtimeFor](key: string, create: boolean = false): ICacheRuntime<T> | undefined {
        let runtime = this[R.runtimeRecords]?.get(key);
        if (!runtime && create) {
            runtime = {generation: 0, invalidationEpoch: 0};
            (this[R.runtimeRecords] ??= new Map()).set(key, runtime);
        }
        return runtime;
    }

    /** Checks whether a current request owns a key.
     *
     * @param key - encoded cache key.
     */
    public [R.hasRequest](key: string): boolean {
        return this[R.runtimeRecords]?.get(key)?.request !== undefined;
    }

    /** Install a public cache replacement through Core's commit boundary.
     *
     * @param data - replacement root adopted verbatim.
     */
    public setData(data: IResourceCacheData<T>): IResourceCacheData<T> {
        this[R.removalEpoch]++;
        return this[R.installState](data, STATE_PUBLIC_REPLACEMENT);
    }

    /** Restore a cache snapshot without reviving replaced requests.
     *
     * @param data - snapshot or exact history endpoint.
     */
    public restore(data: IResourceCacheData<T>): void {
        this[R.removalEpoch]++;
        const generation = ++this[R.restoreGeneration];
        const active: ICacheRequest[] = [];
        this[R.runtimeRecords]?.forEach((runtime) => {
            if (runtime.request) active.push(runtime.request);
        });
        this[R.runtimeRecords] = undefined;
        this[R.viewCache].clear();
        this[R.resolution] = undefined;
        this[R.eviction].reset();
        active.forEach(abortCacheRequest);
        if (generation !== this[R.restoreGeneration]) return;

        const claim: IStateRestoreClaim | undefined = this[S.patchObservers]?.claimRestore(data);
        const ownedReplay = claim?.adopt === true;
        const liveRuntimeRecords = this[R.runtimeRecords] as Map<string, ICacheRuntime<T>> | undefined;
        const liveKeys: string[] = [];
        liveRuntimeRecords?.forEach((runtime, key) => {
            if (runtime.request) liveKeys.push(key);
        });
        const next = buildCacheRestore(
            data, ownedReplay, this.data, liveKeys,
            (key) => this[R.touch](key), (key) => this[R.eviction].lastUsed.has(key)
        );
        this[R.installState](next, {
            origin: 'restore', owner: claim?.owner, representation: claim?.representation ?? 'public',
        });
    }

    /** Commit a prepared root and rebind surviving raw-answer owners during operational COW.
     *
     * @param next - prepared resource graph.
     * @param installation - origin, owner, and graph representation.
     */
    public [R.installState](next: IResourceCacheData<T>, installation: IStateInstallation): IResourceCacheData<T> {
        const previous = this.data;
        if (installation.origin === 'operational') {
            this[R.runtimeRecords]?.forEach((runtime, key) => {
                const answer = runtime.answer;
                if (answer && answer.entry === previous.entries[key] && next.entries[key]) {
                    answer.entry = next.entries[key];
                }
            });
        }
        try {
            return this[S.commitState](next, installation);
        } catch (error: unknown) {
            if (this.data === previous && installation.origin === 'operational') {
                this[R.runtimeRecords]?.forEach((runtime, key) => {
                    const answer = runtime.answer;
                    if (answer && answer.entry === next.entries[key] && previous.entries[key]) {
                        answer.entry = previous.entries[key];
                    }
                });
            }
            throw error;
        }
    }

    /** Record an entry access for eviction ordering.
     *
     * @param key - encoded cache key.
     */
    public [R.touch](key: string): void {
        this[R.eviction].touch(key);
    }

    /** Subscribe and release eviction hysteresis when replacing a registration ID.
     *
     * @param callback - subscriber callback.
     * @param options - subscription identity and read paths.
     */
    public subscribe(callback: TSubscriber, options: ISubscribeOptions = {}): string {
        if (options.id !== undefined && Object.prototype.hasOwnProperty.call(this[S.subscribers], options.id)) {
            this[R.eviction].release();
        }
        // Creating a Pending entry changes its ancestor path, but data-only readers still
        // see exactly the absent defaults (status/isIdle/isPending excepted). Suppress only
        // that first default-only creation; all subsequent notifications remain untouched.
        const absent = new Set<string>();
        const reads = options.reads;
        if (reads !== undefined && reads.size > 0) {
            for (const path of reads) {
                const end = path.lastIndexOf(PATH_SEPARATOR);
                const parent = path.slice(0, end);
                const field = path.slice(end + 1);
                if (!parent.startsWith(ENTRIES_PREFIX) || field === 'status' ||
                    field === 'isIdle' || field === 'isPending' ||
                    !Object.prototype.hasOwnProperty.call(DEFAULT_ENTRY_FIELDS, field)) {
                    absent.clear();
                    break;
                }
                const escaped = parent.slice('entries'.length + PATH_SEPARATOR.length);
                const key = escaped.includes('~') ?
                    escaped.replace(/~1/g, PATH_SEPARATOR).replace(/~0/g, '~') : escaped;
                if (this.data.entries[key]) {
                    absent.clear();
                    break;
                }
                absent.add(key);
            }
        }
        if (absent.size === 0) return super.subscribe(callback, options);
        let epoch = this[R.removalEpoch];
        return super.subscribe(() => {
            // A removal since the last delivery (even one collapsed with the creation) must render: the
            // reader has to reload what vanished.
            const removed = epoch !== this[R.removalEpoch];
            epoch = this[R.removalEpoch];
            // One pass, no copy of the set: every awaited entry still default, and whether all exist by now.
            let defaultCreation = !removed && absent.size > 0;
            let allCreated = true;
            if (defaultCreation) {
                for (const key of absent) {
                    const entry = this.data.entries[key];
                    if (entry === undefined) allCreated = false;
                    else if (!isDefaultPending(entry)) {
                        defaultCreation = false;
                        break;
                    }
                }
            }
            if (defaultCreation) {
                if (allCreated) absent.clear();
            } else {
                absent.clear();
                callback();
            }
        }, options);
    }

    /** Unsubscribe and release any entry the reader retained.
     *
     * @param id - subscription identity.
     */
    public unsubscribe(id: string): void {
        if (Object.prototype.hasOwnProperty.call(this[S.subscribers], id)) this[R.eviction].release();
        super.unsubscribe(id);
    }

    /** Abort the request for one argument set.
     *
     * @param args - arguments identifying the cache key.
     */
    public abort(...args: TArgs): void {
        this[R.abortKey](this[R.keyOf](args));
    }

    /** Aborts every in-flight entry request; late answers are not published. */
    protected didDispose(): void {
        const requests: ICacheRequest[] = [];
        this[R.runtimeRecords]?.forEach((runtime) => {
            if (runtime.request) { requests.push(runtime.request); runtime.request = undefined; }
        });
        requests.forEach(abortCacheRequest);
        super.didDispose();
    }

    /** Abort every in-flight request with one delivered publication. */
    public abortAll(): void {
        this[R.bulkDepth]++;
        try {
            const requests: Array<[string, ICacheRequest]> = [];
            this[R.runtimeRecords]?.forEach((runtime, key) => {
                if (runtime.request) requests.push([key, runtime.request]);
            });
            requests.forEach(([key, request]) => {
                if (this[R.runtimeFor](key)?.request === request) this[R.abortKey](key);
            });
        } finally {
            this[R.finishBulk]();
        }
    }

    /** Mark one cache entry stale without removing its data.
     *
     * @param args - arguments identifying the cache key.
     */
    public invalidate(...args: TArgs): void {
        const key = this[R.keyOf](args);
        const entry = this.data.entries[key];
        if (!entry) return;
        const prepared = prepareCacheInvalidation(this.data, key);
        const runtime = this[R.runtimeFor](key);
        if (runtime?.request) runtime.invalidationEpoch++;
        if (prepared) {
            this[R.installState](prepared, {origin: 'operational', owner: {}, representation: 'owned-operational'});
        } else if (entry.invalidated !== true || entry.failed !== false) {
            try {
                const draft = this.draft;
                applyCacheInvalidation(this.data, draft, key);
            } finally {
                this.emitUpdate();
            }
        }
    }

    /** Preflight then mark every entry stale in one operation. */
    public invalidateAll(): void {
        this[R.invalidateKeys](Object.keys(this.data.entries));
    }

    /** Mark the entries a condition picks stale in one operation, as `invalidate` does for one.
     *
     * The key is the value the entry is stored under: what the `key` option returned, or by default
     * the loader's only argument, the array of its arguments, or `null` when it takes none.
     *
     * @param match - whether to invalidate the entry; asked about every entry before any changes.
     * An entry the condition itself removes or replaces after picking it is left alone.
     */
    public invalidateWhere(match: (key: unknown, entry: TReadonly<IResourceEntry<T>>) => boolean): void {
        this[R.invalidateKeys](selectCacheKeys(() => this.data, match));
    }

    /** Preflight then mark the given entries stale in one publication.
     *
     * @param keys - encoded keys of existing entries.
     */
    private [R.invalidateKeys](keys: readonly string[]): void {
        if (keys.length === 0) return;
        const prepared = prepareCacheInvalidation(this.data, keys);
        for (const key of keys) {
            const runtime = this[R.runtimeFor](key);
            if (runtime?.request) runtime.invalidationEpoch++;
        }
        if (prepared) {
            this[R.installState](prepared, {origin: 'operational', owner: {}, representation: 'owned-operational'});
        } else {
            try {
                const draft = this.draft;
                applyCacheInvalidation(this.data, draft, keys);
            } finally {
                this.emitUpdate();
            }
        }
    }

    /** Forget one entry and cancel its request.
     *
     * @param args - arguments identifying the cache key.
     */
    public forget(...args: TArgs): void {
        this[R.forgetKey](this[R.keyOf](args));
    }

    /** Forgets all entries and cancels their requests in one publication.
     *
     * Takes no arguments; JS subclasses override `clear` on the prototype and the
     * dynamic bind keeps the override reachable.
     */
    public clear(): void {
        this[R.bulkDepth]++;
        try {
            const keys = Object.keys(this.data.entries);
            const live: Array<[string, ICacheRequest]> = [];
            this[R.runtimeRecords]?.forEach((runtime, key) => {
                if (runtime.request !== undefined) live.push([key, runtime.request]);
            });
            if (keys.length === 0 && live.length === 0) return;

            const base = ResourceCacheState.prototype;
            if (live.length === 0 && this[R.forgetKey] === base[R.forgetKey] &&
                this[R.abortKey] === base[R.abortKey] &&
                this[R.removeEntries] === base[R.removeEntries]) {
                // Batch base hooks only when no synchronous abort listener can reenter.
                let hasActiveRequest = false;
                for (let index = 0; index < keys.length; index++) {
                    if (this[R.hasRequest](keys[index])) {
                        hasActiveRequest = true;
                        break;
                    }
                }
                if (!hasActiveRequest) {
                    this[R.removeEntries](keys, false);
                    return;
                }
            }

            keys.forEach((key: string) => this[R.forgetKey](key));
            // Every captured request must settle: forgetKey already aborted the ordinary
            // ones, so this abort only fires for a request forgetKey never reached (its
            // entry was removed by a public replacement). A reentrant same-key request
            // from an abort listener is a different object, absent from this capture,
            // so it survives both.
            live.forEach(([key, request]: [string, ICacheRequest]) => {
                if (this[R.runtimeFor](key)?.request === request) {
                    this[R.abortKey](key);
                }
                requestSettlement.release(request);
            });
        } finally {
            this[R.finishBulk]();
        }
    }

    /** Close a bulk phase without adding a second operation fact. */
    private [R.finishBulk](): void {
        this[R.bulkDepth]--;
        if (this[R.bulkDepth] === 0 && (this[S.draftTouched] || this[S.writes].size > 0)) {
            super.emitUpdate(undefined, true);
        }
    }

    /** Coalesce bulk delivery while retaining queued mutation/install origins.
     *
     * @param installation - root-install fact, when present.
     * @param deferredContinuation - whether the queued publication is being closed.
     */
    protected emitUpdate(
        installation?: IStateInstallation, deferredContinuation: boolean = false
    ): void {
        if (this[R.bulkDepth] === 0) {
            super.emitUpdate(installation, deferredContinuation);
        } else if (!installation && (this[S.writes].size > 0 || !this[S.draftTouched])) {
            this[S.rememberPublication]();
        }
    }

    /** Remove a resolved key after abort-callback reentry has been checked.
     *
     * @param key - encoded cache key.
     */
    public [R.forgetKey](key: string): void {
        this[R.abortKey](key);
        if (this[R.hasRequest](key)) return;
        if (!this.data.entries[key]) {
            this[R.runtimeRecords]?.delete(key);
            if (this[R.runtimeRecords]?.size === 0) this[R.runtimeRecords] = undefined;
            this[R.eviction].lastUsed.delete(key);
            this[R.viewCache].delete(key);
            if (this[R.resolution]?.key === key) this[R.resolution] = undefined;
            return;
        }
        this[R.removeEntries]([key], false);
    }

    /** Check whether a successful entry requires a fresh load.
     *
     * @param entry - current cache entry.
     */
    public [R.isStale](entry: IResourceEntry<T>): boolean {
        if (entry.invalidated || entry.updatedAt === undefined) return true;
        if (this[R.ttl] === Infinity) return false;
        return storeLifecycle.now(this) - entry.updatedAt > this[R.ttl];
    }

    /** Evict least-recently-used unretained entries.
     *
     * @param deferNotification - deliver the removal on a microtask when true.
     */
    public [R.evict](deferNotification: boolean = false): void {
        if (this[R.eviction].shouldSkip(this[R.maxEntries])) return;
        const doomed = this[R.eviction].selectVictims(this[R.maxEntries], (key: string): boolean => {
            return this[R.hasRequest](key) || this[S.subscriberIndex].hasReaderAt(joinPath('entries', key));
        });
        if (doomed.length > 0) this[R.removeEntries](doomed, deferNotification);
    }

    /** Remove actual dictionary slots before reporting their eviction.
     *
     * @param keys - entries to remove.
     * @param deferNotification - defer ordinary subscriber delivery when true.
     */
    public [R.removeEntries](keys: string[], deferNotification: boolean): void {
        removeCacheEntries(this.data, keys, deferNotification, {
            replace: (_previous, next) => this[R.installState](next, {
                origin: 'operational', owner: {}, representation: 'owned-operational',
                publication: deferNotification ? 'deferred' : 'sync',
            }),
            draft: () => this.draft,
            current: () => this.data,
            forgot: (key, replaced) => {
                this[R.removalEpoch]++;
                this[R.eviction].forget(key, replaced);
                if (!replaced) {
                    const runtime = this[R.runtimeFor](key);
                    if (runtime) {
                        runtime.answer = undefined;
                        this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
                    }
                    this[R.viewCache].delete(key);
                    if (this[R.resolution]?.key === key) this[R.resolution] = undefined;
                }
            },
            publish: (defer) => { if (defer) this.emitSoon(); else this.emitUpdate(); },
        });
    }

    /** Check whether a key has neither a request nor a reader.
     *
     * @param key - encoded cache key.
     */
    public [R.isRetentionFree](key: string): boolean {
        return !this[R.hasRequest](key) && !this[S.subscriberIndex].hasReaderAt(joinPath('entries', key));
    }

    /** Whether the key is still as this request left it: the same record, no newer request.
     *
     * @param key - encoded cache key.
     * @param runtime - the record the request was filed in.
     * @param request - the request that left it.
     */
    public [R.isVacant](key: string, runtime: ICacheRuntime<T>, request: ICacheRequest): boolean {
        return this[R.runtimeFor](key) === runtime && runtime.generation === request.generation
            && runtime.request === undefined;
    }

    /** Write one existing entry and publish once, through an owned copy when the state is locked.
     *
     * @param key - encoded cache key.
     * @param entry - the entry read from the current root.
     * @param owner - attribution of a replacement root.
     * @param mutate - applies the write; it asks `current` anew before each field.
     */
    public [R.writeEntry](
        key: string, entry: IResourceEntry<T>, owner: object, mutate: (current: () => IResourceEntry<T>) => void
    ): void {
        const copy = entryCopies.forWrite(this.data, key, entry);
        if (copy) {
            mutate(() => copy.entries[key]);
            this[R.installState](copy, {origin: 'operational', owner, representation: 'owned-operational'});
            return;
        }
        try {
            mutate(writableEntry(this.data, this.draft, key, entry));
        } finally {
            this.emitUpdate();
        }
    }

    /** Detach a request before abort listeners and reset only its surviving cancellation.
     *
     * @param key - encoded cache key.
     */
    public [R.abortKey](key: string): void {
        const runtime = this[R.runtimeFor](key);
        const request = runtime?.request;
        if (!runtime || !request) return;
        const originalEntry = this.data.entries[key];
        runtime.request = undefined;
        request.controller.abort();
        // A listener may have published a copy of the graph, as a write to a locked neighbour does: the entry
        // is then the same answer in a new object, and it still claims the cancelled request.
        const kept = (): boolean => {
            const now = this.data.entries[key];
            return originalEntry ? entryCopies.holdSame(now, originalEntry) : now === undefined;
        };
        if (!kept() || !this[R.isVacant](key, runtime, request)) return;

        const entry = this.data.entries[key];
        if (!entry || (entry.status !== EResourceStatus.Pending && !entry.refreshing)) {
            this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
            return;
        }
        const retryFailed = request.retryingFailure || runtime.answer?.failure !== undefined;
        try {
            this[R.writeEntry](key, entry, request, (current) => {
                if (entry.status === EResourceStatus.Pending) applyResourceStatus(current(), EResourceStatus.Idle);
                else current().refreshing = false;
                current().failed ||= retryFailed;
            });
        } finally {
            if (originalEntry && kept() && this[R.isVacant](key, runtime, request) && this[R.isRetentionFree](key)) {
                this[R.eviction].release();
            }
            this[R.runtimeRecords] = trimCacheRuntime(this[R.runtimeRecords], key, runtime);
        }
    }
}
