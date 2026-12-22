import {IDict} from "../../Models/Base";
import {IInspectable} from "../../Models/Store";
import {SCOPE_TESTING_VISIT, ITestingScopeVisit} from '../../Store/Utils/Models';
import {ICarburetorToken} from "../../Models/Tooling";
import {diagnostics} from "../../Store/Diagnostics/DiagnosticsInstance";
import {storeLifecycle} from '../../Store/Diagnostics/Internal/StoreLifecycle';
import type {ITestClock} from '../../../Testing/ITestClock';
import {IS_DEVELOPMENT} from "../../Store/Utils/DevelopmentFlag";
import {deepClone} from "../../Store/Utils/deepClone";
import {createChildScope} from './ChildCarburetorScope';

const quoteKey = (key: string): string => '"' + key + '"';

/** An object or a function: what a WeakSet can hold and what can carry a `dispose` method. */
const isReference = (value: unknown): value is object =>
    (typeof value === 'object' && value !== null) || typeof value === 'function';

/**
 * One set of carburetor instances. Create a scope per server request instead of keeping
 * module-level singletons: a singleton on the server is shared by every request, which leaks
 * one user's state into another's render.
 *
 * A scope owns every distinct instance created or installed in it, including replaced instances,
 * and disposes them in reverse ownership order.
 */
export class CarburetorScope implements ITestingScopeVisit {
    /** The instances created or installed in this scope so far, keyed by token id. */
    protected instances: Map<string, unknown> = new Map<string, unknown>();

    /** Payload remembered by a token-less hydrate() call, applied lazily on first get.
     *  A repeated lazy hydrate() merges its payload into this (new entries win) and applies
     *  new values to already created instances via fromJSON. An entry is dropped once restored. */
    protected lazyHydration: IDict<unknown> | undefined = undefined;
    /** Distinct owned instances in order of first ownership; disposed in reverse. */
    protected readonly creationOrder: unknown[] = [];
    /** The members of `creationOrder`, so that recording an owner does not search the whole list. */
    private readonly owned = new Set<unknown>();
    /** Token ids whose factories are running, for dependency-cycle errors. */
    protected readonly resolving: string[] = [];
    /** Set once by dispose(); get, set and hydrate refuse afterwards. */
    protected disposed = false;
    /**
     * The owners dispose() closed. A factory that closes the scope and returns an object the scope
     * already owned must not have it closed a second time by get().
     */
    private releasedOwners: WeakSet<object> | undefined = undefined;
    /** Live child scopes, closed before this scope's own instances. */
    protected readonly children: CarburetorScope[] = [];
    /** The scope this one was created from by child(), if any. */
    protected scopeParent: CarburetorScope | undefined = undefined;
    /** Optional test-only clock inherited by child scopes. */
    protected testClock: ITestClock | undefined = undefined;
    /** Set the clock inherited by child scopes and attached to engine stores on handout.
     *
     * @param clock - optional clock assigned to newly handed-out stores
     */
    public useTestClock(clock: ITestClock | undefined): void { this.testClock = clock; }
    /** Attach this scope's clock when the instance is a Carburetor store.
     *
     * @param instance - instance to attach the scope's test clock to when it is an engine store
     */
    protected attachClock(instance: unknown): void {
        if (this.testClock && storeLifecycle.isStore(instance)) storeLifecycle.useClock(instance, this.testClock);
    }

    /** Visits owned instances and descendant scope instances.
     *
     * @param visitStore - callback invoked for each owned instance
     */
    public [SCOPE_TESTING_VISIT](visitStore: (store: unknown) => void): void {
        this.creationOrder.forEach(visitStore);
        this.children.forEach(child => child[SCOPE_TESTING_VISIT](visitStore));
    }

    /** Create a child scope with local tokens.
     *
     * @param localTokens - tokens this child owns and instantiates
     */
    public child(localTokens: readonly ICarburetorToken<unknown>[]): CarburetorScope {
        if (this.disposed) throw new Error('CarburetorScope: scope is disposed');
        const child = createChildScope(this, localTokens);
        child.testClock = this.testClock;
        this.children.push(child);
        return child;
    }

    /**
     * The instance this token stands for, created once per scope on first use.
     *
     * A method, not an arrow field: every overridable member below is, so a subclass override
     * lands on the prototype instead of an own property shadowing it.
     * A failed lazy hydration leaves the token uncreated so a later get() retries.
     *
     * @param token - identifies the slot to create or retrieve
     */
    public get<T extends unknown>(token: ICarburetorToken<T>): T {
        if (this.disposed) throw new Error('CarburetorScope: scope is disposed');
        if (this.instances.has(token.id)) {
            const existing = this.instances.get(token.id) as T;
            this.attachClock(existing);
            return existing;
        }
        const cycleAt = this.resolving.indexOf(token.id);
        if (cycleAt !== -1) {
            const chain = [...this.resolving.slice(cycleAt), token.id].join(' -> ');
            throw new Error('CarburetorScope: dependency cycle: ' + chain);
        }
        this.resolving.push(token.id);
        let created: T;
        try { created = token.create(this); }
        catch (error) { this.resolving.pop(); throw error; }
        this.resolving.pop();
        if (this.disposed) {
            const disposedError = new Error('CarburetorScope: scope is disposed');
            const released = isReference(created) && this.releasedOwners?.has(created);
            if (!released) {
                try { (created as {dispose?: () => void} | null)?.dispose?.(); } catch { /* the disposed error wins */ }
            }
            throw disposedError;
        }
        this.instances.set(token.id, created);
        // Owned before anything that can throw: whatever happens next, dispose() closes it.
        this.own(created);
        try {
            // Inside the guard with fromJSON: attaching a clock and reading the members isInspectable()
            // checks may throw too (a getter, a Proxy, the clock), and the slot must not stay taken then.
            this.attachClock(created);
            // Own keys only: a token named like an Object.prototype member must not match.
            if (this.lazyHydration !== undefined && Object.prototype.hasOwnProperty.call(this.lazyHydration, token.id)
                && this.isInspectable(created)) {
                this.restorePending(token.id, created, this.lazyHydration[token.id]);
            }
        } catch (error) {
            // Keep the failed object in creationOrder: it remains scope-owned and must be
            // disposed even though get() removes its unusable token slot for a later retry.
            if (this.instances.get(token.id) === created) {
                this.instances.delete(token.id);
            }
            if (this.disposed) throw new Error('CarburetorScope: scope is disposed');
            throw error;
        }
        if (this.disposed) throw new Error('CarburetorScope: scope is disposed');
        return created;
    }

    /** Records an instance as owned, once, in the order of first ownership.
     *
     * @param instance - instance this scope disposes from now on
     */
    private own(instance: unknown): void {
        if (this.owned.has(instance)) return;
        this.owned.add(instance);
        this.creationOrder.push(instance);
    }

    /**
     * Replaces an instance — useful for tests and for hydrating a prepared store.
     *
     * @param token - names the slot replaced; later `get` calls for it return the new instance
     * @param instance - stored as-is under the token's id; the factory inside the token never runs;
     * a pending lazy hydrate() entry for the token is dropped, so `set` wins over the payload
     */
    public set<T extends unknown>(token: ICarburetorToken<T>, instance: T): void {
        if (this.disposed) throw new Error('CarburetorScope: scope is disposed');
        const old = this.instances.get(token.id);
        if (old === undefined || old !== instance) {
            this.own(instance);
            if (old !== undefined) this.own(old);
        }
        this.instances.set(token.id, instance);
        this.attachClock(instance);
        this.dropPendingHydration(token.id);
    }

    /** Whether this very payload still waits for the token.
     *
     * @param id - the token id
     * @param payload - the payload staged earlier
     */
    private isPending(id: string, payload: unknown): boolean {
        return this.lazyHydration !== undefined && Object.prototype.hasOwnProperty.call(this.lazyHydration, id)
            && Object.is(this.lazyHydration[id], payload);
    }

    /** Restores an instance from the payload pending for its token, then lets the payload go; one a
     * failed restore leaves behind is applied by the next get().
     *
     * @param id - the token id
     * @param instance - the instance to restore
     * @param payload - the pending payload
     */
    private restorePending(id: string, instance: IInspectable, payload: unknown): void {
        // Cloned, not adopted — same reason as in the eager hydrate() branch.
        instance.fromJSON(deepClone(payload));
        // The restore may itself have hydrated or set the token again: a newer payload stays.
        if (this.isPending(id, payload)) this.dropPendingHydration(id);
    }

    /**
     * Forgets the payload a token-less hydrate() left for a token: a later `set` or an eager
     * hydrate() supersedes it, and get() must not apply it first.
     *
     * @param id - the token id whose pending entry is dropped, if there is one
     */
    private dropPendingHydration(id: string): void {
        if (this.lazyHydration !== undefined && Object.prototype.hasOwnProperty.call(this.lazyHydration, id)) {
            delete this.lazyHydration[id];
        }
    }

    /**
     * Makes a payload the pending one for a token, replacing any older entry, so the first get()
     * of the token restores from it.
     *
     * @param id - the token id the payload is staged for
     * @param value - the payload; get() clones it when it applies it
     */
    private stagePendingHydration(id: string, value: unknown): void {
        // Defined, not assigned: an id named "__proto__" must stay an own entry.
        Object.defineProperty(this.lazyHydration ??= {}, id, {
            value, writable: true, enumerable: true, configurable: true,
        });
    }

    /** Whether this scope already created an instance for the token.
     *
     * @param token - identifies the slot to check
     */
    public has<T extends unknown>(token: ICarburetorToken<T>): boolean {
        return this.instances.has(token.id);
    }

    /** Dispose owned instances once, in reverse ownership order, continuing after errors.
     */
    public dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        let failed = false;
        let firstError: unknown;
        const fail = (error: unknown): void => {
            if (!failed) { failed = true; firstError = error; }
        };
        const children = this.children.slice().reverse();
        // Detached before they close: each closing child would otherwise search this list for itself.
        this.children.length = 0;
        children.forEach(child => {
            try { child.dispose(); } catch (error) { fail(error); }
        });
        const seen = new Set<unknown>();
        for (let index = this.creationOrder.length - 1; index >= 0; index--) {
            const instance = this.creationOrder[index];
            if (seen.has(instance)) continue;
            seen.add(instance);
            if (isReference(instance)) (this.releasedOwners ??= new WeakSet<object>()).add(instance);
            try {
                // Read once, inside the guard: on a getter or a Proxy the read itself may throw,
                // and one object must not cut the others off.
                const dispose = (instance as {dispose?: unknown} | null)?.dispose;
                if (typeof dispose === 'function') dispose.call(instance);
            } catch (error) { fail(error); }
        }
        this.creationOrder.length = 0;
        this.owned.clear();
        this.instances.clear();
        this.lazyHydration = undefined;
        const parent = this.scopeParent;
        if (parent) {
            const childIndex = parent.children.indexOf(this);
            if (childIndex !== -1) parent.children.splice(childIndex, 1);
        }
        if (failed) throw firstError;
    }

    /**
     * Serializable state of every carburetor created in this scope, keyed by token name.
     * Take this after rendering on the server and send it to the client.
     *
     * A detached copy per instance, not its live wire form: the payload must survive the server
     * rendering that produced it. For a one-pass serialize of the live state use `toJSON()`.
     */
    public dehydrate(): IDict<unknown> {
        // Object.fromEntries creates own data properties (CreateDataPropertyOrThrow), unlike
        // `state[id] = value`, which would invoke the inherited `__proto__` accessor setter
        // for an id literally named "__proto__" instead of storing it as an own key.
        const entries: Array<[string, unknown]> = [];

        this.instances.forEach((instance: unknown, id: string) => {
            if (this.isInspectable(instance)) {
                entries.push([id, instance.snapshot()]);
            }
        });

        return Object.fromEntries(entries);
    }

    /**
     * The wire form of every inspected carburetor, keyed by token id: what `JSON.stringify(scope)`
     * serializes, in one pass and without the per-instance copy `dehydrate()` makes. Unlike
     * `dehydrate()` the payload is live — a write after it was taken shows up in it.
     *
     * The same JSON as `JSON.stringify(dehydrate())` for classes whose wire form matches their
     * snapshot (the persist contract: `JSON.stringify(carburetor)`).
     */
    public toJSON(): IDict<unknown> {
        // Object.fromEntries as in dehydrate(): an id named "__proto__" stays an own key.
        const entries: Array<[string, unknown]> = [];

        this.instances.forEach((instance: unknown, id: string) => {
            if (this.isInspectable(instance)) {
                entries.push([id, instance.toJSON()]);
            }
        });

        return Object.fromEntries(entries);
    }

    /**
     * Restores state produced by dehydrate. Tokens whose state is present are instantiated,
     * so the client starts from the same data the server rendered; anything not mentioned in
     * the payload is left to be created on demand.
     *
     * Without `tokens` the payload is kept and applied lazily: the first `get()` of a token
     * whose key is present in the payload restores its state. A token the client forgot to
     * list therefore keeps its state instead of silently starting fresh, and payload keys the
     * client never resolves are simply unused — no development report is made for them in
     * this mode.
     *
     * With `tokens` the listed tokens are restored eagerly. Before creating new instances,
     * hydrate updates existing ones and stages the new payloads for the rest. A dependency
     * therefore gets its new payload once, even when listed after the token that needs it.
     * If reading a selected payload throws, hydration stops without changing pending state.
     *
     * A payload key matching no token is the reverse case: the server sent data the client has
     * no token for. A client deliberately hydrating a subset makes that legitimate, so it is
     * not an error — but it is also exactly what the server and the client declaring one token
     * under different names looks like, so development reports it instead of dropping it
     * silently.
     *
     * @param state - the dehydrate() payload, keyed by token name; keys no token claims are
     * reported in development and otherwise ignored; a second token-less call merges its
     * payload into the pending one (new entries win) and immediately applies new values to
     * already created instances via fromJSON()
     * @param tokens - optional tokens to restore eagerly; without them every payload key is
     * applied lazily, on the first `get()` of the token it names; absent from `state`, the
     * listed tokens are left to be created on demand instead
     */
    public hydrate(state: IDict<unknown>, tokens?: ReadonlyArray<ICarburetorToken<unknown>>): void {
        if (this.disposed) throw new Error('CarburetorScope: scope is disposed');
        if (tokens === undefined) {
            // Cloned, not adopted: `state` is the caller's own payload and may keep being
            // mutated after the call — the lazy application must not see that.
            const cloned = deepClone(state);

            if (this.lazyHydration === undefined) {
                this.lazyHydration = cloned;
            } else {
                const pending = this.lazyHydration;

                // Merge: new entries overwrite pending ones for the same key; entries from an
                // earlier payload under other keys are kept.
                Object.keys(cloned).forEach((key: string) => {
                    // Defined, not assigned: `pending['__proto__'] = value` would run the inherited
                    // setter and leave no own entry, so get() would never find the payload.
                    Object.defineProperty(pending, key, {
                        value: cloned[key], writable: true, enumerable: true, configurable: true,
                    });
                });
            }

            // Apply new values to already created instances right away. They are listed before any restore
            // runs: an instance a restore creates takes its payload in get(), and only there.
            const standing: Array<[string, IInspectable, unknown]> = [];
            Object.keys(cloned).forEach((key: string) => {
                const instance = this.instances.get(key);

                if (instance !== undefined && this.isInspectable(instance)) {
                    standing.push([key, instance, cloned[key]]);
                }
            });
            standing.forEach(([key, instance, payload]) => {
                // An earlier restore may have replaced the instance, or hydrated its token again.
                if (this.instances.get(key) === instance && this.isPending(key, payload)) {
                    this.restorePending(key, instance, payload);
                }
            });

            return;
        }

        const claimed = new Set<string>();
        const selected: Array<{token: ICarburetorToken<unknown>; value: unknown}> = [];

        // Read every selected value before changing scope state: a getter may throw.
        tokens.forEach(token => {
            const {id} = token;
            // Own keys only: a token named like an Object.prototype member must not match.
            if (!claimed.has(id) && Object.prototype.hasOwnProperty.call(state, id)) {
                selected.push({token, value: state[id]});
                claimed.add(id);
            }
        });

        const existing = new Set<string>();

        try {
            // A factory may get() a token further down the list; stage its new payload first.
            selected.forEach(({token, value}) => {
                if (this.instances.has(token.id)) {
                    existing.add(token.id);
                    this.dropPendingHydration(token.id);
                } else {
                    this.stagePendingHydration(token.id, value);
                }
            });

            // Restore existing dependencies before starting any new factories from this loop.
            selected.forEach(({token, value}) => {
                if (!existing.has(token.id)) return;
                const instance = this.get(token);
                // fromJSON takes ownership; the caller's payload may be shared by scopes.
                if (this.isInspectable(instance)) instance.fromJSON(deepClone(value));
            });

            selected.forEach(({token}) => {
                if (!existing.has(token.id)) this.get(token);
            });
        } finally {
            // Used or not reached after a failure, a staged payload does not outlive the call.
            selected.forEach(({token}) => this.dropPendingHydration(token.id));
        }

        if (IS_DEVELOPMENT) {
            const unclaimed = Object.keys(state).filter((key: string) => !claimed.has(key));

            if (unclaimed.length > 0) {
                diagnostics.report(
                    'hydrate() was handed state under keys no token claims: ' +
                    unclaimed.map(quoteKey).join(', ') +
                    '. Those entries were ignored; if one of them looks like a token name, the ' +
                    'server and the client declare that token under different names.'
                );
            }
        }
    }

    /** Whether an instance can be serialized.
     *
     * @param instance - instance to inspect for the serialization interface
     */
    protected isInspectable(instance: unknown): instance is IInspectable {
        if (typeof instance !== 'object' || instance === null) {
            return false;
        }

        const candidate = instance as {toJSON?: unknown; fromJSON?: unknown; snapshot?: unknown};

        return typeof candidate.toJSON === 'function' && typeof candidate.fromJSON === 'function'
            && typeof candidate.snapshot === 'function';
    }
}
