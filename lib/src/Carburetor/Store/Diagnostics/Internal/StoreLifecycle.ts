import type {ITestClock} from '../../../../Testing/ITestClock';
import {sharedSingleton} from '../../Utils/sharedSingleton';
import {CARBURETOR_FLUSH, IInternalSubscriptionProtocol} from '../../Utils/Models';
import {noop} from '../../Utils/Graph/Events/noop';
/** A pending owned timer, re-homable between global and clock timelines. */
interface TimerEntry {
    task: () => void;
    delay: number;
    startedAt: number;
    clock?: ITestClock;
    clockId?: number;
    globalId?: ReturnType<typeof setTimeout>;
}
/** What is kept for one store: lazy signal, owned timers, disposed flag. */
interface IStoreState {
    disposed: boolean;
    controller?: AbortController;
    timers?: Set<TimerEntry>;
    /** Work that must finish with the store, run first at disposal. */
    finalizers?: Set<() => void>;
    clock?: ITestClock;
    /** Wall time minus the clock's time when it was attached: maps the clock onto `Date.now()`'s scale. */
    origin?: number;
}

/** The lifecycle state of every store, and how many of them ever got a clock. */
interface ILifecycleTable {
    /** Lifecycle state per store, created on first need. */
    states: WeakMap<object, IStoreState>;
    /** How many stores ever got a clock; while zero, `now` skips the lookup. */
    clockedStores: number;
}

/** Per-store disposal state kept outside the store: lazy signal, owned timers, disposed flag. */
class StoreLifecycle {
    /**
     * Shared by every copy of the library in the process: a store disposed through one copy is
     * disposed for a helper of another (an ESM `waitForUpdate` on a CJS store), because the state
     * belongs to the store, not to the copy that happens to ask.
     */
    private readonly table = sharedSingleton('storeLifecycle', (): ILifecycleTable => ({
        states: new WeakMap<object, IStoreState>(), clockedStores: 0,
    }));
    /** The error every use after disposal throws. */
    private readonly disposedError = (): Error => new Error('Carburetor: store has been disposed');
    /** Whether a value is a Carburetor store, made by this copy of the library or by another: an ESM and a
     * CJS copy have their own classes, so the marker is a method under a `Symbol.for` key.
     *
     * @param value - candidate of any shape
     */
    public isStore(value: unknown): value is object {
        return typeof value === 'object' && value !== null
            && typeof (value as IInternalSubscriptionProtocol)[CARBURETOR_FLUSH] === 'function';
    }

    /** Attach a test clock to a real Carburetor store at scope handout.
     *
     * Attaching the same clock again is a no-op. Attaching a different clock moves every pending
     * timer onto it. A real timer starts its full delay on the clock (wall time never mixes into the
     * simulated timeline, so the result is deterministic); a timer moving between clocks keeps
     * its remaining delay.
     *
     * @param store - store that will use the test clock
     * @param clock - optional test clock to associate with the store
     */
    public useClock(store: object, clock: ITestClock | undefined): void {
        if (!clock || this.table.states.get(store)?.clock === clock) return;
        // Continuous across the attach: what `now` answers right now stays what it answers next.
        const origin = this.now(store) - clock.now();
        // The clocks are the caller's code and may have disposed the store: its state is read after them.
        const state = this.table.states.get(store);
        if (state?.clock === undefined) this.table.clockedStores++;
        if (!state) {
            this.table.states.set(store, {disposed: false, clock, origin});
            return;
        }
        state.clock = clock;
        state.origin = origin;
        state.timers?.forEach((entry) => this.moveEntry(state!, entry, clock));
    }

    /** The store's current time in milliseconds on the scale of `Date.now()`.
     *
     * Wall time, until a test clock is attached; from then on the clock's own time, offset so that it
     * continues from the wall time at the attach. Entries stamped before the attach stay comparable.
     *
     * @param store - store whose time is read
     */
    public now(store: object): number {
        if (this.table.clockedStores === 0) return Date.now();
        const state = this.table.states.get(store);
        return state?.clock === undefined ? Date.now() : (state.origin as number) + state.clock.now();
    }

    /** Cancel the current handle of an entry. */
    private cancelEntry(entry: TimerEntry): void {
        if (entry.clock !== undefined) {
            if (entry.clockId !== undefined) entry.clock.clearTimeout(entry.clockId);
        } else if (entry.globalId !== undefined) clearTimeout(entry.globalId);
    }

    /** Re-schedule a pending entry on a clock: full delay from a real timer, remaining delay from a clock.
     *
     * @param state - lifecycle state of the store owning the timer
     * @param entry - pending timer entry to move
     * @param clock - clock the entry is re-homed onto
     */
    private moveEntry(
        state: {disposed: boolean; timers?: Set<TimerEntry>},
        entry: TimerEntry,
        clock: ITestClock
    ): void {
        this.cancelEntry(entry);
        const elapsed = entry.clock !== undefined ? entry.clock.now() - entry.startedAt : 0;
        entry.delay = Math.max(0, entry.delay - elapsed);
        entry.startedAt = clock.now();
        entry.clock = clock;
        entry.globalId = undefined;
        entry.clockId = clock.setTimeout((): void => {
            state.timers?.delete(entry);
            if (!state.disposed) entry.task();
        }, entry.delay);
    }

    /** Check whether the store is disposed.
     *
     * @param store - store whose lifecycle is inspected
     */
    public isDisposed(store: object): boolean { return this.table.states.get(store)?.disposed === true; }

    /**
     * Dispose store resources, then run the cleanup steps, preserving the first failure.
     *
     * @param store - store whose resources are disposed
     * @param steps - cleanup steps run in order after the finalizers, timers and signal; each runs
     * even if one throws
     */
    public dispose(store: object, steps: ReadonlyArray<() => void>): void {
        let state = this.table.states.get(store);
        if (state?.disposed) return;
        if (!state) {
            state = {disposed: true};
            this.table.states.set(store, state);
        } else state.disposed = true;
        let failed = false;
        let failure: unknown;
        const recordFailure = (error: unknown): void => {
            if (!failed) { failed = true; failure = error; }
        };
        const finalizers = state.finalizers;
        state.finalizers = undefined;
        finalizers?.forEach((task) => {
            try { task(); } catch (error: unknown) { recordFailure(error); }
        });
        try { state.controller?.abort(); } catch (error: unknown) { recordFailure(error); }
        state.timers?.forEach((entry) => {
            try { this.cancelEntry(entry); } catch (error: unknown) { recordFailure(error); }
        });
        state.timers?.clear();
        for (const step of steps) {
            try { step(); } catch (error: unknown) { recordFailure(error); }
        }
        if (failed) throw failure;
    }

    /** Get the store's abort signal, creating it on demand.
     *
     * @param store - store whose abort signal is requested
     */
    public signal(store: object): AbortSignal {
        const state = this.table.states.get(store) ?? {disposed: false};
        this.table.states.set(store, state);
        state.controller ??= new AbortController();
        if (state.disposed && !state.controller.signal.aborted) state.controller.abort();
        return state.controller.signal;
    }

    /** Run `task` once when the store is disposed, before its signal aborts and its timers stop.
     *
     * Work the store owes to the outside (a deferred persist write) finishes here instead of on a
     * timer that would outlive the store. A store already disposed never runs it.
     *
     * @param store - store whose disposal runs the task
     * @param task - finalizer; a throw is reported by `dispose` after every other step ran
     * @returns a disposer that unregisters the task
     */
    public onDispose(store: object, task: () => void): () => void {
        let state = this.table.states.get(store);
        if (state?.disposed) return noop;
        if (!state) {
            state = {disposed: false};
            this.table.states.set(store, state);
        }
        const finalizers = state.finalizers ??= new Set<() => void>();
        finalizers.add(task);
        return (): void => { finalizers.delete(task); };
    }

    /** Schedule owned work and return a cancellation disposer.
     *
     * @param store - store that owns the timer
     * @param ms - delay before running task
     * @param task - callback to run unless disposed or cancelled
     */
    public after(store: object, ms: number, task: () => void): () => void {
        if (this.isDisposed(store)) throw this.disposedError();
        const state = this.table.states.get(store) ?? {disposed: false};
        this.table.states.set(store, state);
        const timers = state.timers ??= new Set<TimerEntry>();
        const clock = state.clock;
        const entry: TimerEntry = {task, delay: ms, startedAt: 0};
        const callback = (): void => { timers.delete(entry); if (!state.disposed) task(); };
        if (clock) {
            entry.startedAt = clock.now();
            entry.clock = clock;
            entry.clockId = clock.setTimeout(callback, ms);
        } else {
            entry.startedAt = Date.now();
            entry.globalId = setTimeout(callback, ms);
        }
        // The clock is the caller's: reading it or scheduling on it may have disposed the store.
        if (state.disposed) {
            this.cancelEntry(entry);
            return noop;
        }
        timers.add(entry);
        return (): void => { this.cancelEntry(entry); timers.delete(entry); };
    }
}

export const storeLifecycle = new StoreLifecycle();
