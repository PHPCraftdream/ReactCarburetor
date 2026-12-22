import {C} from "../../Models/ComponentSymbols";
import {IDependencyDescription, IDependencySlot, IRenderAttempt, ITrackedCarburetor} from "../../Models/Connection";
import {holdsResource} from "../../Models/holdsResource";
import {EResourceStatus} from "../../../Models/Enums/EResourceStatus";
import {TPath} from "../../../Models/Paths";
import {IResourceSource, TResourceArgs} from "../../../Models/Resource";
import {ICarburetorSubscription} from "../../../Models/Store";
import {isCacheSupersededError} from "../../../Resource/Cache/Reader/isCacheSupersededError";
import {resourceReader} from "../../../Resource/Cache/Reader/resourceReader";
import {completeReads} from "../../../Store/Tracking/Observation/completeReads";
import {sameReads} from "../../../Store/Tracking/Observation/sameReads";
import {transferCompletedReads} from "../../../Store/Tracking/Observation/transferCompletedReads";

/** What a deferred load asks of the component that queued it. */
interface IResourceLoadOwner {
    readonly [C.uid]: string;
    readonly [C.renderAttempt]: IRenderAttempt | undefined;
    readonly [C.pendingAttempt]: IRenderAttempt | undefined;
    readonly [C.committedAttempt]: IRenderAttempt | undefined;
    readonly [C.tracked]: Map<ICarburetorSubscription, ITrackedCarburetor> | undefined;
    readonly [C.onCarburetorUpdate]: () => void;
    forceUpdate(): void;
}

/** One started request: the slot it was started from, and the slot's record of running loads. */
interface IStartedLoad {
    slot: IDependencySlot;
    loads: Map<TPath, Promise<void>>;
    loading: Promise<void>;
}

/**
 * The fetch one `useResource` call queued for after the commit.
 *
 * It belongs to the render attempt that queued it, exactly like the reads do: tentative until the
 * commit that consumes the attempt starts it, discarded with an attempt whose render threw. Every
 * step can re-enter user code, so each one checks again that the component, the slot and the
 * entry are still the ones it started from.
 */
export class DeferredResourceLoad<T, TArgs extends TResourceArgs> {
    /**
     * Captures the read that found a stale entry; nothing starts here.
     *
     * @param owner - the component that read the entry
     * @param attempt - the render attempt the read belongs to
     * @param source - the cache entry's owner
     * @param args - the loader arguments identifying the entry
     * @param path - the canonical path the render resolved the entry to
     * @param isCustom - the source has no field view, so its rejections stay its own
     */
    constructor(
        private readonly owner: IResourceLoadOwner,
        private readonly attempt: IRenderAttempt,
        private readonly source: IResourceSource<T, TArgs>,
        private readonly args: TArgs,
        private readonly path: TPath,
        private readonly isCustom: boolean
    ) {}

    /**
     * Starts the request when the entry is still wanted and still stale.
     *
     * Returns the adoption step to run once the whole queue has started, or nothing when there is
     * none: adopting one entry early would replace the shared absent-default subscription while
     * another entry's first load is still waiting.
     */
    public start(): (() => void) | undefined {
        const {source, args, path} = this;
        const slot = this.owner[C.tracked]?.get(source);
        if (!this.ownsAttempt() || slot === undefined || !holdsResource(slot, source, path)) return undefined;

        const current = source.resolve(...args);
        if (current.path !== path || !resourceReader.worthFetching(current.view)
            || !this.ownsAttempt() || !this.isFiled(slot)) return undefined;

        // Preserve custom-source rejection visibility without allocating terminal metadata.
        if (this.isCustom) {
            void source.load(...args);
            return undefined;
        }

        const loads = slot.resourceLoads ??= new Map();
        const loading = source.load(...args);
        if (loads.get(path) === loading) return undefined;
        if (slot.resourceLoads === loads) loads.set(path, loading);

        const started: IStartedLoad = {slot, loads, loading};
        void loading.then(() => this.finish(started, false), (error: unknown) => {
            if (!isCacheSupersededError(error, source, loading)) {
                if (this.isRunning(started)) loads.delete(path);
                throw error;
            }
            this.finish(started, true);
        });

        // Observe publication at this start, before another queued load can retire it.
        // An absent custom load has no lifecycle transition to recover; its rejection
        // remains owned by the terminal handler above, not an automatic retry.
        const published = source.resolve(...args);
        const publishedLoading = published.path === path && published.present !== false
            && (published.view.status === EResourceStatus.Pending || published.view.refreshing);

        return (): void => this.adopt(started, publishedLoading);
    }

    /** Whether the attempt that queued this load is still the one the component shows. */
    private ownsAttempt(): boolean {
        const {owner, attempt} = this;

        return !attempt.abandoned && owner[C.renderAttempt] === undefined
            && owner[C.pendingAttempt] === attempt && owner[C.committedAttempt] === attempt;
    }

    /**
     * Whether the slot this load started from is still the one filed for the entry.
     *
     * @param slot - the slot found when the load started
     */
    private isFiled(slot: IDependencySlot): boolean {
        return this.owner[C.tracked]?.get(this.source) === slot && holdsResource(slot, this.source, this.path);
    }

    /**
     * Whether the slot still records this very request as the entry's running load.
     *
     * @param started - the request in question
     */
    private isRunning({slot, loads, loading}: IStartedLoad): boolean {
        return slot.resourceLoads === loads && loads.get(this.path) === loading;
    }

    /**
     * Retires a settled request, and re-renders when the entry still needs a fetch.
     *
     * @param started - the request that settled
     * @param superseded - it was replaced before its loader ran, rather than answered
     */
    private finish(started: IStartedLoad, superseded: boolean): void {
        const {source, args, path} = this;
        const {slot, loads} = started;
        if (!this.isRunning(started)) return;
        loads.delete(path);
        if (!this.isFiled(slot)) return;

        const settled = source.resolve(...args);
        if (!this.isFiled(slot) || slot.resourceLoads !== loads || loads.has(path)
            || settled.path !== path || (superseded
            && (settled.view.status === EResourceStatus.Pending || settled.view.refreshing))) return;

        if (resourceReader.rearm(settled.view)
            || (superseded && settled.present === false && resourceReader.worthFetching(settled.view))) {
            this.owner.forceUpdate();
        }
    }

    /**
     * Whether adoption may still write to the slot.
     *
     * @param started - the request being adopted
     * @param committed - the description the slot had when adoption began
     */
    private canAdopt(started: IStartedLoad, committed: IDependencyDescription): boolean {
        return this.ownsAttempt() && this.isFiled(started.slot) && started.slot.committed === committed
            && this.isRunning(started);
    }

    /**
     * Subscribes the slot to what the started entry's automatic retry depends on.
     *
     * All starts keep the original absent-default wrapper until the entire queue has run.
     *
     * @param started - the request being adopted
     * @param publishedLoading - the start was seen publishing a loading state
     */
    private adopt(started: IStartedLoad, publishedLoading: boolean): void {
        const {owner, source, args, path} = this;
        const {slot} = started;
        const committed = slot.committed;
        if (committed === undefined || slot.installed === undefined || !this.canAdopt(started, committed)) return;

        const adopted = source.resolve(...args);
        if (adopted.path !== path || !this.canAdopt(started, committed)) return;

        // Copy, then close and transfer: never extend a filed closed set.
        const reads = new Set(committed.reads);
        resourceReader.collect(adopted, read => { reads.add(read); });
        const completed = completeReads(reads);
        if (!sameReads(slot.installed.reads, completed)) {
            source.subscribe(owner[C.onCarburetorUpdate], transferCompletedReads(completed, owner[C.uid]));
            // A source override can reenter while subscribing. Do not publish
            // this attempt's handle over a newer commit or a released slot.
            if (!this.ownsAttempt() || owner[C.tracked]?.get(source) !== slot
                || slot.committed !== committed || slot.installed?.carburetor !== source
                || !this.isRunning(started)) return;
            slot.installed = {carburetor: source, reads: completed};
            committed.reads = completed;
        }

        // A later start can abort an already-started loader before adoption.
        // Filing its Idle status cannot recover the notification already missed;
        // its ordinary promise still waits for the retired loader's answer.
        const demand = source.resolve(...args);
        if (demand.path !== path || !this.canAdopt(started, committed)) return;
        if (publishedLoading && demand.view.status !== EResourceStatus.Pending
            && !demand.view.refreshing && resourceReader.worthFetching(demand.view)) {
            // Schedule a fresh render/commit, never load recursively here.
            owner.forceUpdate();
        }
    }
}
