"use client";

import {C} from "../Models/ComponentSymbols";

import * as React from "react";
import {TEffect, TEffectCleanup, TEffectDeps} from "../../Models/Base";
import {ICarburetorSubscription} from "../../Models/Store";
import {getUid} from "../../Store/Utils/getUid";
import {
    IConnection,
    IRenderAttempt,
    ITrackedCarburetor,
    ITrackedView,
} from "../Models/Connection";
import {shallowEqual} from "../shallowEqual";
import {renderOwner} from "../../Derived/reporting/renderOwner";
// See DevelopmentFlag.ts: the literal member expression is what bundlers substitute.
declare const process: {env: {NODE_ENV?: string}};

const RENDER_KEY = "render";

type TRender = () => React.ReactNode;

/** The boundary built around each raw render: one per class, or per function assigned to an instance. */
const boundaries = new WeakMap<TRender, TRender>();

/**
 * Keys for per-instance state. Symbol-keyed so no subclass field name, however generic, can ever
 * collide with them: `assigned` is a plausible name for a subclass's own state.
 */
const RENDER_ASSIGNED: unique symbol = Symbol('carburetor.antiHookComponent.renderAssigned');
const MOUNT_SUPER_SKIPPED: unique symbol = Symbol('carburetor.antiHookComponent.mountSuperSkipped');

/** Formats an unmount-teardown failure the same way Effects.tsx's own describeFailure does. */
const describeUnmountFailure = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error));

export abstract class AntiHookComponentFoundation<P = {}, S = {}> extends React.Component<P, S> {
    /** This component's identity: the id its carburetor subscriptions are keyed and replaced under. */
    public [C.uid]: string = getUid();

    /**
     * Per-effect state: the deps it last ran with, the cleanup it returned, and the pass that declared
     * it. The key is the effect's name, or the effect function itself; the two cannot collide.
     *
     * Absent until the first `useEffect` call: a component that declares no effects never
     * allocates this map.
     */
    public [C.effects]: Map<string | TEffect, {
        deps: TEffectDeps;
        cleanup: TEffectCleanup | undefined;
        pass: number;
    }> | undefined = undefined;

    /**
     * Carburetors read through `useCarburetor`/`useComputed`/`useResource`: one dependency slot
     * per carburetor, keyed by the carburetor itself and written by commits out of what a fresh
     * render attempt collected.
     *
     * Absent until the first commit that has something to track: a `connect()`-only component
     * never reads through `useCarburetor`/`useComputed`/`useResource`, so it never allocates
     * this map.
     *
     * The committed descriptions outlive unmount: releaseSubscriptions keeps them, so a
     * replayed mount lifecycle can restore the subscriptions without a render to refill them.
     * The records themselves do not: a commit whose attempt never touched a record drops it.
     */
    public [C.tracked]: Map<ICarburetorSubscription, ITrackedCarburetor> | undefined = undefined;

    /**
     * Persistent `connect()` declarations, in declaration order.
     *
     * Never pruned: a connection lives from the field initializer that created it until the
     * component itself is torn down, unlike `tracked`, which `commitSubscriptions` drops the
     * moment a render stops touching it. What a commit clears on an untouched connection is
     * its committed description — ending the subscription; the declaration stays reusable.
     *
     * Absent until the first declaration, so a component that connects to nothing allocates no list.
     */
    public [C.connections]: IConnection[] | undefined = undefined;

    /** `useCarburetor`'s per-carburetor root views, created on first use; see buildTrackedView. */
    protected [C.trackedViews]: WeakMap<ICarburetorSubscription, ITrackedView<object>> | undefined;

    /** The render attempt currently open, if any; recorders write only while this is set. */
    public [C.renderAttempt]: IRenderAttempt | undefined = undefined;

    /** The last closed attempt, waiting for the commit that may consume it. */
    public [C.pendingAttempt]: IRenderAttempt | undefined = undefined;

    /**
     * The attempt the last commit consumed: identity, not a counter, says whether this commit
     * has a new render behind it.
     */
    public [C.committedAttempt]: IRenderAttempt | undefined = undefined;

    /** The render assigned to the instance, typically by a constructor; absent when it is the prototype's. */
    private [RENDER_ASSIGNED]: TRender | undefined = undefined;

    /** Dev only: the most-derived `componentDidMount` override never called `super.componentDidMount()`. */
    private [MOUNT_SUPER_SKIPPED] = false;

    /**
     * Installs the render-attempt boundary as a non-configurable own accessor, so the moment
     * `render` first exists — a prototype method looked up through it, or a value later
     * assigned to it — it is wrapped.
     *
     * An own instance accessor, not a prototype one: class fields are installed with
     * `Object.defineProperty` semantics, which would replace an inherited prototype accessor
     * instead of calling it, so only an own property installed ahead of the subclass's own
     * field initializers can intercept anything. It has to be installed here rather than from
     * a React lifecycle hook, too: React never calls a mount hook for a component that defines
     * `getDerivedStateFromProps` or `getSnapshotBeforeUpdate`, so a fallback installed there
     * silently never runs for exactly those components.
     *
     * `configurable: false` is what makes a class-field `render` fail loudly instead of
     * quietly replacing the accessor: a field initializer defines its property with
     * `configurable: true`, and redefining a non-configurable property to one that is
     * configurable is rejected outright, so the engine throws `TypeError: Cannot redefine
     * property: 'render'` at construction, before the component ever renders. A configurable
     * accessor would instead let the field initializer silently overwrite it — the mount's
     * first render would already run unwrapped, with no render-attempt open, before any later
     * check could catch it. `no-lifecycle-class-property` (H13) is what turns this into a
     * clear, actionable message: it flags a class-field `render` at lint time, before the
     * throw ever happens at runtime.
     *
     * The setter stays reachable through plain assignment (`this.render = fn`, typically from
     * a constructor body): assignment goes through `[[Set]]`, which calls an accessor's setter,
     * not `[[DefineOwnProperty]]` — the two are distinguishable at the engine level, which is
     * why one can stay supported while the other is rejected.
     *
     * One descriptor, and with it one `get`/`set` pair, serves every instance: V8 keeps accessor
     * functions in the hidden class, so a fresh pair per instance drops every instance after the
     * first into dictionary-mode properties. The state the pair needs lives in a symbol-keyed field.
     */
    private [C.installRenderBoundary](): void {
        Object.defineProperty(this, RENDER_KEY, AntiHookComponentFoundation.renderDescriptor);
    }

    /**
     * Reads `render`: the value a constructor assigned, or else the prototype's, wrapped in the
     * boundary that opens and closes a render attempt around it.
     *
     * Static, and referenced through the base class, so every instance shares it and no subclass
     * member of the same name can replace it.
     */
    private static renderGetter(this: AntiHookComponentFoundation<unknown, unknown>): unknown {
        const raw = this[RENDER_ASSIGNED] ?? Reflect.get(Object.getPrototypeOf(this), RENDER_KEY, this);

        return typeof raw === 'function'
            ? AntiHookComponentFoundation.boundaryOf(raw as TRender)
            : raw;
    }

    /**
     * Sets `render` directly — typically a constructor assignment.
     *
     * Shared the same way as `renderGetter`.
     *
     * @param this - the instance whose `render` is assigned
     * @param value - the value assigned to `this.render`; wrapped only when it is a function
     */
    private static renderSetter(this: AntiHookComponentFoundation<unknown, unknown>, value: unknown): void {
        this[RENDER_ASSIGNED] = typeof value === 'function' ? value as TRender : undefined;
    }

    /** What `installRenderBoundary` defines on each instance; shared by all of them. */
    private static readonly renderDescriptor: PropertyDescriptor = {
        configurable: false,
        enumerable: false,
        get: AntiHookComponentFoundation.renderGetter,
        set: AntiHookComponentFoundation.renderSetter,
    };

    /**
     * Installs the render boundary once `super` has wired up React's own instance state.
     *
     * @param props - forwarded to `React.Component` untouched
     */
    constructor(props: Readonly<P>) {
        super(props);

        this[C.installRenderBoundary]();

        // Development-only mount-super check, for overrides that never call super.
        if (process.env.NODE_ENV !== 'production') {
            const overrides = Reflect.get(
                Object.getPrototypeOf(this),
                'componentDidMount',
                this
            ) !== AntiHookComponentFoundation.prototype.componentDidMount;

            this[MOUNT_SUPER_SKIPPED] = overrides;
        }
    }

    /**
     * Dev-only check for a `componentDidMount` override that never called `super`:
     * the mount render closed but its attempt was never consumed by a commit, so the
     * base's mount work did not run.
     *
     * The check applies to components with static `getDerivedStateFromProps` or an
     * instance-level `getSnapshotBeforeUpdate` too: React still calls `componentDidMount`
     * for them. Because the mount commit's lifecycle may itself be the one skipped, the
     * report can only fire at the next entry into a base lifecycle — the first
     * `componentDidUpdate` or the unmount. Checking earlier (a microtask or timer after
     * render) would fire on discarded concurrent renders, Suspense siblings and
     * StrictMode's double render.
     *
     * Detection covers prototype overrides; a `componentDidMount` assigned in a subclass
     * constructor is not reported — declare overrides as methods.
     */
    private [C.mountSuperCheck](): void {
        if (
            this[MOUNT_SUPER_SKIPPED] &&
            this[C.committedAttempt] === undefined &&
            this[C.pendingAttempt] !== undefined && !this[C.pendingAttempt]!.abandoned
        ) {
            this[MOUNT_SUPER_SKIPPED] = false;
            this[C.reportTeardownFailure](
                'a componentDidMount override did not call super.componentDidMount(), so the ' +
                'subscriptions, deferred loads and effects of the mount render were never ' +
                'established; call super.componentDidMount() first (H12).'
            );
        }
    }

    /**
     * A re-render of the parent must not cascade down the tree. Precise invalidation only
     * governs updates coming from a carburetor; without this gate every parent render would
     * re-render every descendant, which is the very cost the engine exists to avoid.
     *
     * This is safe here because a component does not depend on its parent to learn about
     * state: when its own data changes it re-renders itself through forceUpdate, which
     * bypasses shouldComponentUpdate.
     *
     * @param nextProps - the incoming props, shallow-compared against the current ones; an object
     * or arrow rebuilt by the parent still counts as changed and lets the update through
     * @param nextState - the incoming state, compared with shallowEqual the same way; updates a
     * carburetor triggers never depend on this gate, since forceUpdate bypasses it
     */
    public shouldComponentUpdate(nextProps: Readonly<P>, nextState: Readonly<S>): boolean {
        return !shallowEqual(this.props, nextProps) || !shallowEqual(this.state, nextState);
    }

    /** Establishes the subscriptions this render collected, then fetches and runs effects. */
    public componentDidMount(): void {
        this[C.commitSubscriptions]();
        this[C.loadStaleResources]();
        this[C.runEffectPass]();
    }

    /** The same commit work as on mount, with the previous props' effects torn down first. */
    public componentDidUpdate(prevProps: Readonly<P>): void {
        if (this[MOUNT_SUPER_SKIPPED]) {
            this[C.mountSuperCheck]();
        }

        this[C.commitSubscriptions]();
        this[C.loadStaleResources]();
        this.unUseEffects(prevProps);
        this[C.runEffectPass]();
    }

    /**
     * Releases everything this component holds: effect cleanups first, subscriptions last.
     *
     * Every stage runs isolated, so one that throws costs the component neither the stages after
     * it nor a store a subscription to a component that no longer exists — a cleanup that fails,
     * or the component-wide `unUseEffects` that does, must not be able to stop the release of
     * what follows. What the stages collected is reported once the whole teardown finished, the
     * way the store's delivery paths report their failures, rather than re-thrown into React's
     * unmount path.
     */
    public componentWillUnmount(): void {
        if (this[MOUNT_SUPER_SKIPPED]) {
            this[C.mountSuperCheck]();
        }

        const failures: string[] = [];
        const errors: unknown[] = [];

        // Each stage is inlined rather than run through a shared helper taking a callback: a
        // fresh arrow per stage per unmount is exactly the kind of per-call allocation R16-09
        // removes, and the three stages differ only in which method runs and what to say if it
        // throws, so a loop would need the same three closures to describe them.
        try {
            this.unUseEffects(this.props);
        } catch (error: unknown) {
            errors.push(error);
            failures.push('the component-wide unUseEffects callback threw while a component ' +
                'unmounted: ' + describeUnmountFailure(error) + '. The teardown completed anyway.');
        }

        try {
            this[C.releaseEffects]();
        } catch (error: unknown) {
            errors.push(error);
            failures.push('an effect cleanup threw while a component unmounted: ' +
                describeUnmountFailure(error) + '. The teardown completed anyway.');
        }

        try {
            this[C.releaseSubscriptions]();
        } catch (error: unknown) {
            errors.push(error);
            failures.push('releasing subscriptions threw while a component unmounted: ' +
                describeUnmountFailure(error) + '. The teardown completed anyway.');
        }

        for (let i = 0; i < failures.length; i++) {
            this[C.reportTeardownFailure](failures[i], errors[i]);
        }
    }

    /**
     * The boundary around one raw render: opens a render attempt before it runs, marks the
     * attempt abandoned when the render throws (an error, or a Suspense thenable), and
     * closes it right after — a commit never consumes what an abandoned render collected.
     *
     * It works on the instance it is called on, so every instance of a class shares it. The raw
     * render runs against that real instance — there is no proxy standing in for it, so a
     * subclass's native `#private` field or accessor brand-checks the exact object it was
     * installed on and just works.
     *
     * @param realRender - the subclass's own render
     */
    private static boundaryOf(realRender: TRender): TRender {
        const known = boundaries.get(realRender);

        if (known !== undefined) {
            return known;
        }

        const boundary = function (this: AntiHookComponentFoundation<unknown, unknown>): React.ReactNode {
            // An assigned render may call the one it replaced (`this.render = this.render.bind(this)`):
            // both are one render, and a second attempt would discard what the first collected.
            if (this[C.renderAttempt] !== undefined) {
                return realRender.call(this);
            }

            const attempt = this[C.openRenderAttempt]();
            // Only the development escape diagnostic reads the owner; production allocates nothing here.
            const development = process.env.NODE_ENV !== 'production';
            const previousOwner = development ? renderOwner.get() : undefined;

            if (development) {
                renderOwner.set({
                    uid: this[C.uid],
                    hasTracked: (source) => attempt.tracked !== undefined && attempt.tracked.has(source),
                });
            }

            try {
                return realRender.call(this);
            } catch (error: unknown) {
                attempt.abandoned = true;

                throw error;
            } finally {
                if (development) {
                    renderOwner.set(previousOwner);
                }

                this[C.closeRenderAttempt](attempt);
            }
        } as TRender;

        boundaries.set(realRender, boundary);

        return boundary;
    }

    /**
     * Opens a fresh render attempt: every collection starts absent, and is allocated by
     * whichever read API first needs it during this render.
     *
     * Any previous tentative state is discarded by replacement — it simply stops being
     * reachable — so an abandoned collection can never bleed into a new attempt.
     */
    private [C.openRenderAttempt](): IRenderAttempt {
        const attempt: IRenderAttempt = {
            props: this.props,
            state: this.state,
            tracked: undefined,
            connections: undefined,
            deferredLoads: undefined,
            abandoned: false,
        };

        this[C.renderAttempt] = attempt;

        return attempt;
    }

    /**
     * Closes a render attempt: it becomes the candidate the next commit may consume.
     *
     * From here until the next open there is no current attempt, so nothing records: the
     * render→commit gap is inert, and reads through captured views — from handlers, effects or
     * other components' callbacks — cannot alter this render's dependency set.
     *
     * @param attempt - the attempt just closed; kept as pending even when the render threw
     */
    private [C.closeRenderAttempt](attempt: IRenderAttempt): void {
        this[C.pendingAttempt] = attempt;
        this[C.renderAttempt] = undefined;

        const views = this[C.trackedViews];
        if (views !== undefined && attempt.tracked !== undefined) {
            for (const [source, entry] of attempt.tracked) {
                const tracked = views.get(source);
                if (tracked?.attempt === attempt && tracked.entry === entry) {
                    tracked.attempt = undefined;
                    tracked.entry = undefined;
                }
            }
        }
    }


    public abstract [C.loadStaleResources](): void;
    protected abstract useEffects(): void;
    public abstract [C.runEffectPass](): void;
    protected abstract unUseEffects(prevProps: P): void;
    public abstract [C.releaseEffects](): void;
    public abstract get [C.onCarburetorUpdate](): () => void;
    public abstract [C.commitSubscriptions](): void;
    public abstract [C.releaseSubscriptions](): void;
    public abstract [C.reportTeardownFailure](failure: string, error?: unknown): void;
}
