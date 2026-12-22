"use client";

import {C} from "../Models/ComponentSymbols";

import {IDict, TEffect, TEffectDeps, TDisposer, TReadonly, TStoreEffect} from "../../Models/Base";
import {IComputed} from "../../Models/Derived";
import {storeEffect} from "../../Tooling/storeEffect";
import {diagnostics} from "../../Store/Diagnostics/DiagnosticsInstance";
import {AntiHookComponentReads} from "./Reads";
import {shallowEqual} from "../shallowEqual";
import {ICarburetor, ICarburetorEvents, TSelector} from "../../Models/Store";

declare const process: {env: {NODE_ENV?: string}};

interface IEffectRecord {
    deps: TEffectDeps;
    cleanup: (() => void) | undefined;
    /** The pass that last declared the effect, or `OUTSIDE_PASS`. */
    pass: number;
}

/** Marks what was declared outside `useEffects`: no pass can tell it was dropped, so unmount releases it. */
const OUTSIDE_PASS = 0;

const describeFailure = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error));

/**
 * Whether a store effect's recorded dependencies are still the ones given: the store form keeps
 * `[store, select, effect]`, the computed form `[computed, effect]`.
 *
 * @param deps - the dependencies recorded under the effect's name
 * @param source - the store or computed
 * @param second - the selector, or the computed form's effect
 * @param third - the store form's effect; absent for a computed
 */
const sameStoreEffect = (deps: TEffectDeps, source: unknown, second: unknown, third: unknown): boolean =>
    third === undefined
        ? deps.length === 2 && deps[0] === source && deps[1] === second
        : deps.length === 3 && deps[0] === source && deps[1] === second && deps[2] === third;
export abstract class AntiHookComponentEffects<P = {}, S = {}> extends AntiHookComponentReads<P, S> {
    /** Number of the last `useEffects` pass, from 1; negative while no pass is running. */
    private [C.effectPass]: number = OUTSIDE_PASS;

    /**
     * Where a subclass declares its effects; called after every commit.
     *
     * An effect or event this pass does not declare any more is cleaned up once the pass returns,
     * so a declaration may stand behind a condition.
     */
    protected useEffects(): void {
    }

    /**
     * Runs one `useEffects` pass, then releases what earlier passes declared and this one did not.
     *
     * A pass that throws releases nothing: it did not get to say which effects it still wants.
     */
    public [C.runEffectPass](): void {
        const pass = Math.abs(this[C.effectPass]) + 1;

        this[C.effectPass] = pass;

        try {
            this.useEffects();
        } finally {
            this[C.effectPass] = -pass;
        }

        this[C.releaseUndeclaredEffects](pass);
    }

    // noinspection JSUnusedLocalSymbols
    /** Where a subclass tears down what the previous props' effects set up. */
    protected unUseEffects(_prevProps: P): void {
    }

    /**
     * Reports one failure a teardown or an effect replacement collected, dev only.
     *
     * Reporting is the last thing these paths do with a failure: a callback that failed must be
     * heard about, but never at the cost of the work queued behind it or of React's lifecycle
     * seeing the error. The guard is the one the store's delivery paths use, so a production
     * build reports nothing.
     *
     * @param failure - the message to report, already naming what ran and what it cost
     * @param error - the thrown value behind the message, handed to the failure handler as it was
     * thrown; absent for a report that names no thrown value
     */
    public [C.reportTeardownFailure](failure: string, error?: unknown): void {
        diagnostics.reportFailure(error === undefined ? new Error(failure) : error, 'teardown');
        if (process.env.NODE_ENV !== 'production') {
            diagnostics.report(failure);
        }
    }

    /**
     * Records of effects keyed by the effect function itself; allocated lazily.
     */
    private [C.functionEffects]: Map<TEffect, IEffectRecord> | undefined = undefined;

    /** Event registrations are stored under an internal symbol to avoid subclass field collisions. */
    private [C.eventSubscriptions]?: Array<{
        store: object;
        name: PropertyKey;
        handler: (payload: never) => void;
        dispose: TDisposer;
        pass: number;
    }>;

    /**
     * Subscribes a stable handler to a typed store event while `useEffects` keeps declaring it.
     * One registration is kept per handler; changing its store or event replaces that registration.
     *
     * @param store - the event-capable carburetor
     * @param name - the event to receive
     * @param handler - a stable (normally `@bind`) event handler
     */
    protected useEvent<TEvents extends object, K extends keyof TEvents>(
        store: ICarburetorEvents<TEvents>,
        name: K,
        handler: (payload: TEvents[K]) => void
    ): void {
        let registrations = this[C.eventSubscriptions];

        if (registrations === undefined) {
            registrations = [];
            this[C.eventSubscriptions] = registrations;
        }

        const pass = Math.max(this[C.effectPass], OUTSIDE_PASS);
        const current = registrations.find(record => record.handler === handler);

        if (current && current.store === store && current.name === name) {
            current.pass = pass;

            return;
        }
        if (current) {
            current.dispose();
            registrations.splice(registrations.indexOf(current), 1);
        }
        const dispose = store.on(name, handler);
        registrations.push({
            store: store as object,
            name: name as PropertyKey,
            handler: handler as (payload: never) => void,
            dispose,
            pass,
        });
    }

    /**
     * Runs `effect` with a store's selection after the commit and again whenever the selection
     * changes, with no read in `render` needed to bring it back: the effect watches the store.
     *
     * The first run gets the current selection and `undefined` as the previous one. What a run
     * returns is its cleanup, called before the next run and on unmount. A change runs the effect
     * when the store publishes it, not after a React commit; an effect that needs the DOM rendered
     * from the same data belongs in `useEffect`. Keep `select` and `effect` stable (module
     * functions or `@bind` methods): a new function restarts the watch, like a changed dependency.
     *
     * @param name - the key in the per-effect record, shared with `useEffect`
     * @param store - the store to watch
     * @param select - picks the value the effect depends on
     * @param effect - runs with the selection and the one before it
     */
    protected useStoreEffect<T, R>(
        name: string,
        store: Pick<ICarburetor<T>, 'getData' | 'watch'>,
        select: TSelector<T, R>,
        effect: TStoreEffect<TReadonly<R>>
    ): void;
    /**
     * The same for a computed value: `effect` runs with it after the commit and again whenever the
     * computed delivers a change.
     *
     * @param name - the key in the per-effect record, shared with `useEffect`
     * @param computed - the derived value to follow, over any number of stores
     * @param effect - runs with the value and the one before it
     */
    protected useStoreEffect<R>(name: string, computed: IComputed<R>, effect: TStoreEffect<R>): void;
    /**
     * Implementation of both overloads: four arguments watch a store's selection, three a computed.
     *
     * @param name - the key in the per-effect record
     * @param source - the store, or the computed
     * @param selectOrEffect - the selector for a store, the effect for a computed
     * @param effect - the effect for a store; absent for a computed
     */
    protected useStoreEffect(
        name: string,
        source: Pick<ICarburetor<unknown>, 'getData' | 'watch'> | IComputed<unknown>,
        selectOrEffect: TSelector<unknown, unknown> | TStoreEffect<unknown>,
        effect?: TStoreEffect<unknown>
    ): void {
        // useEffects runs on every render: with the same three references nothing is allocated.
        const records = this[C.effects];
        const known = records === undefined ? undefined : records[name];

        if (known !== undefined && sameStoreEffect(known.deps, source, selectOrEffect, effect)) {
            known.pass = Math.max(this[C.effectPass], OUTSIDE_PASS);

            return;
        }

        if (effect === undefined) {
            const computed = source as IComputed<unknown>;
            const run = selectOrEffect as TStoreEffect<unknown>;

            // This is useStoreEffect itself: the call prefer-store-effect points everyone else at.
            // oxlint-disable-next-line carburetor/prefer-store-effect
            this.useEffect(name, () => storeEffect(computed, run), [computed, run]);

            return;
        }

        const store = source as Pick<ICarburetor<unknown>, 'getData' | 'watch'>;
        const select = selectOrEffect as TSelector<unknown, unknown>;

        // oxlint-disable-next-line carburetor/prefer-store-effect
        this.useEffect(name, () => storeEffect(store, select, effect), [store, select, effect]);
    }

    /**
     * Runs `callBack` when its dependencies changed since the last run, keyed by name.
     *
     * Two effects sharing one name would overwrite each other's deps and cleanup — see the
     * no-duplicate-effect-name rule. For a stable effect function (module-level or a `@bind`
     * method), prefer the function-keyed overload below: the function itself is the key, so
     * no collision is possible.
     *
     * @param name - the key in the per-effect record
     * @param callBack - the effect body
     * @param deps - compared shallowly with the last run's
     */
    protected useEffect(name: string, callBack: TEffect, deps: TEffectDeps): void;
    /**
     * Runs a stable effect function when its dependencies changed since the last run.
     *
     * The effect function itself is the key, so two different functions never collide, however
     * they are named. Intended for module-level functions and `@bind` methods; an inline
     * closure is a new function every render and would re-run every time — use the name-keyed
     * overload for those.
     *
     * Whatever the effect returns is treated as its cleanup, exactly as in the name-keyed form.
     *
     * @param effect - the stable effect function, used as its own key
     * @param deps - compared shallowly with the last run's
     */
    protected useEffect(effect: TEffect, deps: TEffectDeps): void;
    /**
     * Implementation of both overloads: a string first argument keys the effect by name, a function by itself.
     *
     * @param nameOrEffect - the effect name, or the stable effect function used as its own key
     * @param callBackOrDeps - the effect body in the name-keyed form, the dependencies in the function-keyed one
     * @param deps - the dependencies in the name-keyed form
     */
    protected useEffect(
        nameOrEffect: string | TEffect,
        callBackOrDeps?: TEffect | TEffectDeps,
        deps?: TEffectDeps
    ): void {
        const pass = Math.max(this[C.effectPass], OUTSIDE_PASS);

        if (typeof nameOrEffect === 'string') {
            const callBack = callBackOrDeps as TEffect;

            const records = this[C.effects];
            const known = records && Object.prototype.hasOwnProperty.call(records, nameOrEffect)
                ? records[nameOrEffect] : undefined;

            if (known && shallowEqual(known.deps, deps!)) {
                known.pass = pass;

                return;
            }

            const record: IEffectRecord = {deps: deps!, cleanup: undefined, pass};

            this[C.ensureEffects]()[nameOrEffect] = record;
            this[C.runEffect](known, record, callBack!);

            return;
        }

        const depsOrNone = deps === undefined ? callBackOrDeps as TEffectDeps : deps;
        const records = this[C.functionEffects];
        const known = records && records.get(nameOrEffect);

        if (known && shallowEqual(known.deps, depsOrNone)) {
            known.pass = pass;

            return;
        }

        let functionRecords = records;

        if (functionRecords === undefined) {
            functionRecords = new Map<TEffect, IEffectRecord>();
            this[C.functionEffects] = functionRecords;
        }

        const record: IEffectRecord = {deps: depsOrNone, cleanup: undefined, pass};

        functionRecords.set(nameOrEffect, record);
        this[C.runEffect](known, record, nameOrEffect);
    }

    /**
     * Runs the replaced cleanup isolated, then the new setup into `record`.
     *
     * Shared by both keying forms, which store `record` before calling this: a setup that
     * throws leaves the new deps standing with no cleanup, and nothing still points at the
     * cleanup that already ran. A replaced cleanup is teardown work, so its failure is
     * reported once the replacement finished, never thrown at the new run.
     *
     * @param known - the record being replaced, if the effect ran before
     * @param record - the new record, already stored under its key
     * @param callBack - the effect body to run
     */
    private [C.runEffect](
        known: IEffectRecord | undefined,
        record: IEffectRecord,
        callBack: TEffect
    ): void {
        // The replaced cleanup is teardown work: it must not cost us the new run, so its
        // failure waits for the report until the replacement finished.
        const failures: unknown[] = [];

        if (known && known.cleanup) {
            try {
                known.cleanup();
            } catch (error: unknown) {
                failures.push(error);
            }
        }

        try {
            const cleanup = callBack();

            record.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
        } finally {
            failures.forEach((error: unknown) => this[C.reportTeardownFailure](
                'an effect cleanup threw while an effect was replaced: ' +
                describeFailure(error) + '. The new effect ran anyway.', error
            ));
        }
    }

    /**
     * Returns the effects dictionary, allocating it on first use.
     *
     * A component that never calls `useEffect` never needs this dictionary; allocating it here,
     * rather than as a class field default, keeps that component from paying for it.
     */
    private [C.ensureEffects](): IDict<IEffectRecord> {
        if (this[C.effects] !== undefined) {
            return this[C.effects]!;
        }

        const records: IDict<IEffectRecord> = Object.create(null);
        this[C.effects] = records;

        return records;
    }

    /**
     * Cleans up and forgets every effect and event the pass that just returned did not declare.
     *
     * The record goes before its cleanup runs, so declaring the effect again later runs it anew
     * even with the deps it had. Each cleanup is isolated the way unmount isolates them.
     *
     * @param pass - the number of the pass that returned
     */
    private [C.releaseUndeclaredEffects](pass: number): void {
        const records = this[C.effects];
        const functionRecords = this[C.functionEffects];
        const registrations = this[C.eventSubscriptions];

        // Most components declare no effects; this runs after every commit, so they pay nothing.
        if (records === undefined && functionRecords === undefined && registrations === undefined) return;

        const isDropped = (declared: number): boolean => declared !== pass && declared !== OUTSIDE_PASS;
        let dropped: Array<() => void> | undefined;

        if (records !== undefined) {
            for (const name of Object.keys(records)) {
                const record = records[name];
                if (!isDropped(record.pass)) continue;
                delete records[name];
                if (record.cleanup) (dropped ??= []).push(record.cleanup);
            }
        }

        if (functionRecords !== undefined) {
            for (const [effect, record] of functionRecords) {
                if (!isDropped(record.pass)) continue;
                functionRecords.delete(effect);
                if (record.cleanup) (dropped ??= []).push(record.cleanup);
            }
        }

        if (registrations?.some(registration => isDropped(registration.pass))) {
            this[C.eventSubscriptions] = registrations.filter(registration => !isDropped(registration.pass));
            for (const registration of registrations) {
                if (isDropped(registration.pass)) (dropped ??= []).push(registration.dispose);
            }
        }

        dropped?.forEach(cleanup => {
            try {
                cleanup();
            } catch (error: unknown) {
                this[C.reportTeardownFailure](
                    'the cleanup of an effect that useEffects no longer declares threw: ' +
                    describeFailure(error) + '. The other cleanups ran anyway.', error
                );
            }
        });
    }

    /**
     * Runs every effect's cleanup once, on unmount, and forgets them.
     *
     * Each cleanup is isolated, so one that throws costs the cleanups after it neither their
     * turn nor their record: the whole set is dropped once every cleanup has had its turn, and
     * what they collected is reported instead of thrown into the unmount that called this.
     *
     * Absent effects (never allocated) skip straight past: nothing ran, nothing to release.
     */
    public [C.releaseEffects](): void {
        const records = this[C.effects];

        this[C.effects] = undefined;

        const functionRecords = this[C.functionEffects];

        this[C.functionEffects] = undefined;

        const eventSubscriptions = this[C.eventSubscriptions];
        this[C.eventSubscriptions] = undefined;

        if (records === undefined && functionRecords === undefined && eventSubscriptions === undefined) {
            return;
        }

        const failures: unknown[] = [];

        if (records !== undefined) {
            Object.keys(records).forEach((name: string) => {
                const cleanup = records[name].cleanup;

                if (cleanup) {
                    try {
                        cleanup();
                    } catch (error: unknown) {
                        failures.push(error);
                    }
                }
            });
        }

        if (functionRecords !== undefined) {
            functionRecords.forEach((record: IEffectRecord) => {
                const cleanup = record.cleanup;

                if (cleanup) {
                    try {
                        cleanup();
                    } catch (error: unknown) {
                        failures.push(error);
                    }
                }
            });
        }

        eventSubscriptions?.forEach(record => {
            try {
                record.dispose();
            } catch (error: unknown) {
                failures.push(error);
            }
        });

        // One report per teardown, covering both string-keyed and function-keyed cleanups.
        failures.forEach((error: unknown) => this[C.reportTeardownFailure](
            'an effect cleanup threw while a component unmounted: ' +
            describeFailure(error) + '. The teardown completed anyway.', error
        ));
    }
}
