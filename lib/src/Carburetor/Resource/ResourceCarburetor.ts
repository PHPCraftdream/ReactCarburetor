import {R} from "../Store/Diagnostics/Internal/ResourceSymbols";
import {S} from "../Store/Diagnostics/Internal/StoreIdentity";
import {storeLifecycle} from "../Store/Diagnostics/Internal/StoreLifecycle";
import {reportRecoveryFailure} from "../Store/Diagnostics/Failures/reportRecoveryFailure";
import {EResourceStatus} from "../Models/Enums/EResourceStatus";
import {
    IResourceData, IResourceSnapshot, TResourceArgs, TResourceKey, TResourceLoader,
} from "../Models/Resource";
import {ISlotRequest, ISlotRuntime} from "./Keys/Models";
import {TSignalLoader} from "./Keys/TSignalLoader";
import {defaultResourceKey} from "./Keys/defaultResourceKey";
import {encodeResourceKeyValue} from "./Keys/encodeResourceKeyValue";
import {validateResourceKey} from "./Keys/validateResourceKey";
import {IResourceCarburetorOptions} from "./ResourceOptions";
import {validateResourceLimits} from "./validateResourceLimits";
import {dropEventArgs} from "./Slot/dropEventArgs";
import {TDisposer} from "../Models/Base";
import {
    IStateInstallation, IStateRestoreClaim, IPatchObserver, STATE_PUBLIC_REPLACEMENT,
} from "../Models/Paths";
import {Carburetor} from "../Store/Carburetor";
import {prepareSlotRequest} from "./Slot/prepareSlotRequest";
import {restoreSlotData} from "./Slot/restoreSlotData";
import {createAnswerMemory} from "./Slot/answerMemory";
import {getInitialResourceData} from "./Slot/getInitialResourceData";
import {prepareSlotPublication} from "./Keys/prepareSlotPublication";
import {applyResourceStatus} from "./Status/applyResourceStatus";
import {DEFAULT_MAX_ENTRIES, DEFAULT_TTL} from "./Cache/State/Runtime/Models";
import {describeRejection} from "./Status/describeRejection";
import {createSupersededError} from "./Status/createSupersededError";
import {readClock} from "./Status/readClock";
import {noop} from "../Store/Utils/Graph/Events/noop";

/** An async value with explicit status: shared requests per key, fresh memory answers
 * without a request; `suspend` serves only the key an answer settled under. */
export class ResourceCarburetor<T, TArgs extends TResourceArgs = []> extends Carburetor<IResourceData<T>> {
    /** Loader retained independently of subclass names. */
    public [R.loader]!: TResourceLoader<T, TArgs>;
    /** Request and answer ownership stays empty until the slot is first used. */
    private [R.runtime]: ISlotRuntime<T, TArgs> | undefined;
    /** Changes when a newer operation takes ownership during synchronous callbacks. */
    public [R.operationVersion]: number = 0;
    /** Allocates the shared runtime record only when the slot first needs one. */
    private [R.ensureRuntime](): ISlotRuntime<T, TArgs> {
        return this[R.runtime] ??= {};
    }
    /** Takes the loader this resource calls, and starts out empty; a newer start aborts it. */
    public constructor(
        loader: (...args: [...TArgs, AbortSignal]) => Promise<T>,
        options?: IResourceCarburetorOptions<TArgs>,
    );
    public constructor(loader: (...args: TArgs) => Promise<T>, options?: IResourceCarburetorOptions<TArgs>);
    /** Loader arguments must be fixed-length without optional members; see `TSignalLoader`. */
    public constructor(loader: TSignalLoader<T, TArgs>, options?: IResourceCarburetorOptions<TArgs>);
    /** Takes the loader this resource calls, and starts out empty; a newer start aborts it.
     *
     * @param loader - the loader called with the request arguments and an abort signal.
     * @param options - optional `ttl`, `maxEntries`, `key` and `scheduler` settings. */
    public constructor(loader: TResourceLoader<T, TArgs>, options: IResourceCarburetorOptions<TArgs> = {}) {
        validateResourceLimits(options.ttl, options.maxEntries);
        if (options.key !== undefined) validateResourceKey(options.key);
        super(getInitialResourceData<T>(), options.scheduler);
        this[R.memory] = createAnswerMemory<T>(
            options.ttl === undefined ? DEFAULT_TTL : options.ttl,
            options.maxEntries === undefined ? DEFAULT_MAX_ENTRIES : options.maxEntries,
            () => storeLifecycle.now(this),
        );
        this[R.keyOption] = options.key;
        // Handles are bound so an event handler may adopt them directly (D2); bodies stay on the
        // prototype so an untyped subclass's prototype override wins over the own property.
        this.load = this.load.bind(this);
        this.refresh = this.refresh.bind(this);
        this.clear = (): void => this[R.clear]();
        this[R.loader] = loader;
    }
    /** Earlier successful answers by key; LRU-bounded, fresh by `ttl`, runtime-only (D1);
     * defaults `ttl` 30_000, `maxEntries` 100 — the cache's defaults. */
    private [R.memory]!: ReturnType<typeof createAnswerMemory<T>>;
    /** Custom key function from options; omitted, the default key derivation applies. */
    private readonly [R.keyOption]: TResourceKey<TArgs> | undefined;
    /** Starts a load, or joins the one already in flight for the same arguments (D2). */
    public load(...args: TArgs): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        return this[R.load](args);
    }
    /** Always restarts the request for these arguments; stale answers reload through it (D2, D4). */
    public refresh(...args: TArgs): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const settled = dropEventArgs(args);
        let key: string;
        try {
            key = this[R.keyOf](settled);
        } catch (error: unknown) {
            return Promise.reject(error);
        }
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        return this[R.start](settled, false, true, key);
    }
    /** Cancels in flight, drops the answer and the whole memory, back to Idle (D2). */
    public clear: () => void;
    /** The shared entry point behind the bound `load`: skip, memory hit, join, or request. */
    public [R.load](args: TArgs): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const settled = dropEventArgs(args);
        let key: string;
        try {
            key = this[R.keyOf](settled);
        } catch (error: unknown) {
            return Promise.reject(error);
        }
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const state = this.data;
        const answer = this[R.runtime]?.answer;
        if (state.status === EResourceStatus.Success && answer?.key === key
            && this[R.isFresh](state.updatedAt)) return Promise.resolve();
        // A request in flight for this key (e.g. a refresh) wins over a remembered answer.
        const current = this[R.runtime]?.request;
        if (current?.key === key) return current.promise;
        const remembered = this[R.memory].fresh(key);
        if (remembered) {
            // A memory hit takes ownership: the in-flight request of another key must not settle.
            const operationVersion = ++this[R.operationVersion];
            this[R.cancelInFlight]();
            if (this[R.operationVersion] !== operationVersion) return Promise.resolve();
            this[R.publishMemory](key, remembered, false);
            return Promise.resolve();
        }
        return this[R.start](settled, false, false, key);
    }
    /** Records resource history as complete wire snapshots, including the private settled
     * key; opaque recording skips payload construction while keeping exact write paths. */
    public attachPatchListener(observer: IPatchObserver): TDisposer {
        this[S.patchPort].opaque = true;
        return super.attachPatchListener(observer);
    }
    /** A public whole-state replacement has no request key of its own and does not cancel
     * a loader; the state root is adopted verbatim. */
    public setData(data: IResourceData<T>): IResourceData<T> {
        const replacing = data !== this.data;
        const keyChanged = replacing && this[R.runtime]?.answer?.key !== undefined;
        if (keyChanged) {
            return this[S.commitState](data, {origin: 'replacement', representation: 'public', wildcard: true});
        }
        return this[S.commitState](data, STATE_PUBLIC_REPLACEMENT);
    }
    /** The state plus the key its answer settled under, so the restored slot knows the arguments. */
    public snapshot(): IResourceSnapshot<T> {
        return {...super.snapshot(), key: this[R.runtime]?.answer?.key};
    }
    /** Owns the raw state graph for history, including the wire key it adds. */
    public captureHistory(own: <V>(value: V) => V): IResourceSnapshot<T> {
        const state = own(this.getData());
        Object.defineProperty(state, 'key', {
            value: this[R.runtime]?.answer?.key, configurable: true, enumerable: true, writable: true,
        });
        return state;
    }
    /** The wire form: live data plus the settled answer key, without a copy; a detached copy is `snapshot()`. */
    public toJSON(): IResourceSnapshot<T> {
        return {...this.getData(), key: this[R.runtime]?.answer?.key};
    }
    /** Installs a snapshot as the current state and re-establishes the answer's identity with it. */
    public restore(data: IResourceSnapshot<T>): void {
        const operationVersion = ++this[R.operationVersion];
        this[R.cancelInFlight]();
        if (this[R.operationVersion] !== operationVersion) return;
        const claim: IStateRestoreClaim | undefined = this[S.patchObservers]?.claimRestore(data);
        const ownedReplay = claim?.adopt === true;
        const owner = claim?.owner;
        const settled = data.status === EResourceStatus.Success || data.status === EResourceStatus.Error;
        const nextKey = settled ? data.key : undefined;
        const keyChanged = this[R.runtime]?.answer?.key !== nextKey;
        // A restored Pending status has no live request behind it: normalize before
        // installation, preserving held history endpoints and their native backlinks.
        const status = data.status === EResourceStatus.Pending ? EResourceStatus.Idle : data.status;
        const nextData: IResourceData<T> = restoreSlotData(data, status, ownedReplay);
        const runtime = this[R.ensureRuntime]();
        const previousAnswer = runtime.answer;
        runtime.answer = status === EResourceStatus.Success || status === EResourceStatus.Error ? {
            key: nextKey, owner: nextData,
            ...(status === EResourceStatus.Error
                ? {failure: {value: new Error(nextData.error || ''), message: nextData.error}}
                : {}),
        } : undefined;
        const installation: IStateInstallation = {
            origin: 'restore', owner, representation: claim?.representation ?? 'public',
            wildcard: keyChanged ? true : undefined,
        };
        try {
            this[S.commitState](nextData, installation);
        } catch (error: unknown) {
            if (this[R.operationVersion] === operationVersion && this.data !== nextData) {
                runtime.answer = previousAnswer;
            }
            throw error;
        }
    }
    /** Hydration goes through restore(), not the base adopt-and-diff shortcut: only
     * restore() re-establishes the key and normalizes a restored Pending status. */
    public fromJSON(value: unknown): void {
        this.restore(value as IResourceSnapshot<T>);
    }
    /** Whole-root installation reconciles failure ownership before patch observers run. */
    protected didSetData(): void {
        if (this[R.runtime]?.answer && this[R.runtime]!.answer!.owner !== this.data) {
            this[R.runtime]!.answer = undefined;
        }
        this[R.reconcileError]();
    }
    /** Reconciles draft/update writes before their subscribers see the published state. */
    protected preEmit(): void {
        this[R.reconcileError]();
    }
    /** Keep raw failure ownership attached only to the state and message that produced it. */
    private [R.reconcileError](): void {
        const state = this.data;
        const runtime = this[R.runtime];
        const answer = runtime?.answer;
        if (answer && answer.owner !== state) {
            answer.failure = undefined;
            answer.key = undefined;
            answer.owner = state;
        }
        if (state.status === EResourceStatus.Error) {
            if (!answer || !answer.failure || answer.failure.message !== state.error) {
                this[R.ensureRuntime]().answer = {
                    key: answer?.key, owner: state,
                    failure: {value: new Error(state.error || ''), message: state.error},
                };
            }
        } else if (answer) {
            answer.failure = undefined;
        }
    }
    /** The raw rejection value, which the serializable state cannot carry. */
    public getLastError(): unknown {
        return this[R.runtime]?.answer?.failure?.value;
    }
    /** Reads the value, suspending while it loads and rethrowing when it failed;
     * publications are deferred to a microtask because a render must not notify subscribers. */
    public suspend(...args: TArgs): T {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        const state = this.data;
        const key = this[R.keyOf](args);
        const answer = this[R.runtime]?.answer;
        if (state.status === EResourceStatus.Success && answer?.key === key) {
            if (this[R.isFresh](state.updatedAt)) return state.data as T;
            // Stale but present: serve it and revalidate in the background, like the cache.
            const request = this[R.runtime]?.request;
            if (request?.key !== key) void this[R.start](args, true, true, key, true).catch(noop);
            return state.data as T;
        }
        if (state.status === EResourceStatus.Error && answer?.key === key) {
            if (answer.failure) throw answer.failure.value;
            throw new Error(state.error || 'Carburetor: resource failed');
        }
        const request = this[R.runtime]?.request;
        // A background revalidation was started by a render read: it must not suspend the tree.
        if (request?.key === key && request.background) return this.data.data as T;
        if (request?.key === key) throw request.promise;
        const remembered = this[R.memory].fresh(key);
        if (remembered) {
            const operationVersion = ++this[R.operationVersion];
            this[R.cancelInFlight]();
            if (this[R.operationVersion] !== operationVersion) return remembered.data;
            this[R.publishMemory](key, remembered, true);
            return remembered.data;
        }
        throw this[R.start](args, true, false, key);
    }
    /** Cancels the in-flight request and drops remembered answers. */
    protected didDispose(): void {
        this[R.operationVersion]++;
        this[R.cancelInFlight]();
        if (this[R.runtime]) this[R.runtime]!.answer = undefined;
        this[R.memory].clear();
        super.didDispose();
    }
    /** Cancels the request in flight; its result is ignored when it arrives. */
    public abort(): void {
        if (!this[R.runtime]?.request) return;
        const operationVersion = ++this[R.operationVersion];
        this[R.cancelInFlight]();
        if (this[R.operationVersion] !== operationVersion) return;
        const runtime = this[R.runtime]!;
        const previous = this.data;
        const next = prepareSlotPublication(previous, {
            status: EResourceStatus.Idle, data: previous.data, error: previous.error, updatedAt: previous.updatedAt,
        });
        runtime.answer = undefined;
        if (next) {
            // Foreign/locked state: reset through an owned graph; commitState publishes once.
            this[S.commitState](next, {
                origin: 'operational', owner: this[R.clearToken] ??= {}, representation: 'owned-operational',
            });
            return;
        }
        applyResourceStatus(this.draft, EResourceStatus.Idle);
        this.emitUpdate();
    }
    /** Cancels in flight, drops the answer and the whole memory, back to the initial state. */
    public [R.clear](): void {
        const operationVersion = ++this[R.operationVersion];
        this[R.cancelInFlight]();
        if (this[R.operationVersion] !== operationVersion) return;
        this[R.memory].clear();
        const hadAnswer = this[R.runtime]?.answer !== undefined;
        if (this[R.runtime]) this[R.runtime]!.answer = undefined;
        this[S.commitState](getInitialResourceData<T>(), {
            origin: 'operational', owner: this[R.clearToken] ??= {},
            representation: 'owned-operational', wildcard: hadAnswer || undefined,
        });
    }
    /** Reused publication owner for clear(), so history does not accumulate tokens. */
    private [R.clearToken]?: object;
    /** Detach ownership before abort listeners run synchronously. */
    public [R.cancelInFlight](): void {
        const runtime = this[R.runtime];
        const request = runtime?.request;
        if (!runtime || !request) return;
        runtime.request = undefined;
        request.controller.abort();
    }
    /** The one path into a request: it installs request ownership before publishing Pending.
     *
     * @param key - precomputed encoded key, or undefined to derive it from the arguments.
     * @param args - the loader arguments identifying the slot's request.
     * @param deferNotification - defer the Pending publication (suspend's render path).
     * @param force - restart even when a request for the key is already in flight.
     * @param background - mark the request as a render-read revalidation that must not suspend. */
    public [R.start](
        args: TArgs, deferNotification: boolean, force = false, key?: string, background = false,
    ): Promise<void> {
        if (storeLifecycle.isDisposed(this)) throw new Error('Carburetor: store has been disposed');
        key ??= this[R.keyOf](args);
        const current = this[R.runtime]?.request;
        if (!force && current?.key === key) return current.promise;
        const superseded = current?.key === key ? current : undefined;
        const stateBeforeAbort = this.data;
        const operationVersion = ++this[R.operationVersion];
        this[R.cancelInFlight]();
        if (storeLifecycle.isDisposed(this)) {
            if (superseded) this[R.adopt](superseded, Promise.resolve());
            throw new Error('Carburetor: store has been disposed');
        }
        const replacement = this[R.runtime]?.request;
        if (this[R.operationVersion] !== operationVersion || this.data !== stateBeforeAbort) {
            const outcome = replacement?.key === key
                ? replacement.promise : Promise.reject<void>(createSupersededError());
            if (superseded) this[R.adopt](superseded, outcome);
            return outcome;
        }
        const previousState = this.data;
        const previousStatus = previousState.status;
        const previousError = previousState.error;
        const previousAnswer = this[R.runtime]?.answer;
        let nextState: IResourceData<T> | undefined;
        const controller = new AbortController();
        let resolveRequest!: () => void;
        let rejectRequest!: (error: unknown) => void;
        const promise = new Promise<void>((resolve, reject) => {
            resolveRequest = resolve;
            rejectRequest = reject;
        });
        const request: ISlotRequest<TArgs> = {
            key, args, controller, promise, resolve: resolveRequest, generation: operationVersion, background,
        };
        const runtime = this[R.ensureRuntime]();
        runtime.request = request;
        runtime.answer = undefined;
        if (superseded) this[R.adopt](superseded, promise);
        try {
            nextState = prepareSlotRequest(previousState);
            if (nextState) {
                this[S.commitState](nextState, {
                    origin: 'operational', owner: request, representation: 'owned-operational',
                    publication: deferNotification ? 'deferred' : 'sync',
                });
            } else {
                applyResourceStatus(this.draft, EResourceStatus.Pending);
                if (this[R.isCurrent](request)) this.draft.error = undefined;
                if (this[R.isCurrent](request)) {
                    if (deferNotification) this.emitSoon();
                    else this.emitUpdate();
                }
            }
        } catch (error: unknown) {
            if (this[R.isCurrent](request)) {
                runtime.request = undefined;
                runtime.answer = previousAnswer;
                try {
                    controller.abort();
                } catch {
                    // Keep the publication failure as the request's rejection.
                }
                if (this[R.operationVersion] === operationVersion) {
                    try {
                        // The former root goes back as it was, unless it claims the cancelled request's Pending.
                        if (this.data === nextState && previousStatus !== EResourceStatus.Pending) {
                            this[S.commitState](previousState, {
                                origin: 'operational', owner: request, representation: 'owned-operational',
                            });
                        } else if (this.data === previousState || this.data === nextState) {
                            try {
                                const draft = this.draft;
                                applyResourceStatus(draft, previousStatus === EResourceStatus.Pending
                                    ? EResourceStatus.Idle : previousStatus);
                                draft.error = previousError;
                            } finally {
                                this.emitUpdate();
                            }
                        }
                    } catch (recovery: unknown) {
                        reportRecoveryFailure(recovery, 'settlement'); // The publication failure stays.
                    }
                }
            }
            void promise.catch(noop);
            rejectRequest(error);
            return promise;
        }
        if (!this[R.isCurrent](request)) {
            rejectRequest(createSupersededError());
            return promise;
        }
        if (storeLifecycle.isDisposed(this)) {
            this[R.runtime]!.request = undefined;
            void promise.catch(noop);
            rejectRequest(createSupersededError());
            return promise;
        }
        let answer: Promise<T>;
        try {
            // The union loader type is not directly callable; the runtime always passes the signal.
            answer = (this[R.loader] as (...args: readonly unknown[]) => Promise<T>)(...args, controller.signal);
        } catch (error: unknown) {
            answer = Promise.reject(error);
        }
        void answer.then(
            (data: T) => this[R.settleSuccess](request, data),
            (error: unknown) => this[R.settleError](request, error)
        ).then(resolveRequest, rejectRequest);
        return promise;
    }
    /** A replaced request's awaiters observe the successor's outcome.
     *
     * @param old - the replaced request; handed over at once, an aborted loader may never settle it.
     * @param successor - the replacement request's promise the old awaiters now observe. */
    private [R.adopt](old: ISlotRequest<TArgs>, successor: Promise<void>): void {
        void old.promise.catch(noop);
        old.resolve(successor);
    }
    /** The identity of a set of arguments, for telling one request from another. */
    public [R.keyOf](args: TArgs): string {
        const key = this[R.keyOption];
        if (key) return encodeResourceKeyValue(key(...args));
        return defaultResourceKey(args);
    }
    /** Whether an answer at `updatedAt` is still usable without a new request (D4). */
    private [R.isFresh](updatedAt: number | undefined): boolean {
        return this[R.memory].isFresh(updatedAt);
    }
    /** Makes a remembered answer the current one, published once; deferred in render.
     *
     * @param key - the encoded key the remembered answer settled under.
     * @param remembered - the remembered answer's data and update time.
     * @param deferNotification - defer the publication (suspend's render path). */
    private [R.publishMemory](
        key: string, remembered: {data: T; updatedAt: number}, deferNotification: boolean,
    ): void {
        const runtime = this[R.ensureRuntime]();
        const keyChanged = runtime.answer?.key !== key;
        const previousState = this.data;
        const nextState = prepareSlotPublication(
            previousState,
            {status: EResourceStatus.Success, data: remembered.data, error: undefined,
                updatedAt: remembered.updatedAt});
        const installation: IStateInstallation = {
            origin: 'operational', owner: this[R.memoryToken] ??= {},
            representation: 'owned-operational', publication: deferNotification ? 'deferred' : 'sync',
        };
        try {
            if (nextState) {
                // Owned graph like a request; key set first so sync history/subscribers see it.
                runtime.answer = {key, owner: nextState};
                this[S.commitState](nextState, keyChanged ? {...installation, wildcard: true} : installation);
            } else {
                runtime.answer = {key, owner: previousState};
                const draft = this.draft;
                applyResourceStatus(draft, EResourceStatus.Success);
                draft.data = remembered.data;
                draft.error = undefined;
                draft.updatedAt = remembered.updatedAt;
                // Nothing but the key moved: force the publication restore() uses for key changes.
                if (keyChanged) this[S.commitState](this.data, {...installation, wildcard: true});
                else if (deferNotification) this.emitSoon();
                else this.emitUpdate();
            }
        } catch (error: unknown) {
            if (runtime.answer?.owner !== this.data) runtime.answer = undefined;
            throw error;
        }
    }
    /** Reused publication owner for memory hits, so history does not accumulate tokens. */
    private [R.memoryToken]?: object;
    /** Whether this exact request still owns the slot. */
    public [R.isCurrent](request: ISlotRequest<TArgs>): boolean {
        return this[R.runtime]?.request === request && !request.controller.signal.aborted;
    }
    /** Stores the answer of the request that still owns this slot.
     *
     * @param request - the in-flight request being settled; must still own the slot.
     * @param data - the loader's answer to publish and remember. */
    public [R.settleSuccess](request: ISlotRequest<TArgs>, data: T): void {
        if (!this[R.isCurrent](request)) return; // Superseded: the caller's clock is not asked.
        const clock = readClock(this);
        if (clock.failed) {
            this[R.settleError](request, clock.error); // Without a time the request fails, not left in flight.
            throw clock.error;
        }
        if (!this[R.isCurrent](request)) return; // The clock may have disposed the store.
        const runtime = this[R.ensureRuntime]();
        runtime.request = undefined;
        const previous = this.data;
        const next = prepareSlotPublication(
            previous, {status: EResourceStatus.Success, data, error: undefined, updatedAt: clock.now},
        );
        runtime.answer = {key: request.key, owner: next ?? previous};
        if (next) {
            // A locked state settles through an owned graph. Remembered first: what a subscriber clears stays so.
            this[R.memory].remember(request.key, data, clock.now);
            try {
                this[S.commitState](next, {origin: 'operational', owner: request, representation: 'owned-operational'});
            } catch (error: unknown) {
                if (runtime.answer?.owner !== this.data) {
                    runtime.answer = undefined;
                    this[R.memory].forget(request.key);
                }
                throw error;
            }
            return;
        }
        try {
            const draft = this.draft;
            applyResourceStatus(draft, EResourceStatus.Success);
            draft.data = data;
            draft.error = undefined;
            draft.updatedAt = clock.now;
            this[R.memory].remember(request.key, data, clock.now);
        } finally {
            this.emitUpdate();
        }
    }
    /** Stores the raw rejection with explicit presence, even when its value is undefined.
     *
     * @param request - the in-flight request being settled; must still own the slot.
     * @param error - the loader's raw rejection value, stored for `getLastError`. */
    public [R.settleError](request: ISlotRequest<TArgs>, error: unknown): void {
        if (!this[R.isCurrent](request)) return;
        const runtime = this[R.ensureRuntime]();
        const rejection = describeRejection(error);
        const clock = readClock(this);
        if (clock.failed) rejection.thrown ??= {error: clock.error}; // The failure is published all the same.
        const now = clock.failed ? this.data.updatedAt : clock.now;
        // The clock is the caller's: asked first, then whether this request still owns the slot.
        if (this[R.runtime] !== runtime || this[R.operationVersion] !== request.generation
            || !this[R.isCurrent](request)) {
            if (rejection.thrown) throw rejection.thrown.error;
            return;
        }
        runtime.request = undefined;
        const previous = this.data;
        const next = prepareSlotPublication(previous,
            {status: EResourceStatus.Error, data: previous.data, error: rejection.message, updatedAt: now});
        runtime.answer = {
            key: request.key, owner: next ?? previous, failure: {value: error, message: rejection.message},
        };
        // A failed answer for this key must not be served from memory again (D4).
        this[R.memory].forget(request.key);
        if (next) {
            // Foreign/locked state: settle through an owned graph; commitState publishes once.
            try {
                this[S.commitState](next, {origin: 'operational', owner: request, representation: 'owned-operational'});
            } catch (commitError: unknown) {
                if (runtime.answer?.owner !== this.data) runtime.answer = undefined;
                throw commitError;
            }
        } else {
            try {
                const draft = this.draft;
                applyResourceStatus(draft, EResourceStatus.Error);
                draft.error = rejection.message;
                draft.updatedAt = now;
            } finally {
                this.emitUpdate();
            }
        }
        if (rejection.thrown) throw rejection.thrown.error;
    }
}
