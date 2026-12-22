import {diagnostics} from "../../Store/Diagnostics/DiagnosticsInstance";
import {ICarburetor} from "../../Models/Store";
import {IPersistDisposer, IStorageLike, IPersistOptions} from "../../Models/Tooling";
import {storeLifecycle} from "../../Store/Diagnostics/Internal/StoreLifecycle";
import {joinPath} from "../../Store/Paths/joinPath";
import {getUid} from "../../Store/Utils/getUid";
import {releaseEach} from "../../Store/Diagnostics/Failures/releaseEach";
import {reportRecoveryFailure} from "../../Store/Diagnostics/Failures/reportRecoveryFailure";
import {CARBURETOR_PERSIST_DRAIN} from "../../Store/Utils/Models";
import {discardStored} from "./DiscardStored";
import {readFallback} from "./ReadFallback";
import {reportRestoreFailure} from "./ReportRestoreFailure";

type TPersistOptions = Pick<IPersistOptions, "onError" | "coalesce" | "throttleMs" | "partitions" | "previousKeys">;

/** The partitioned storage layout: one key per branch (`key + "." + branch`), a legacy
 * whole-store entry as the read fallback, a sealed first flush as the write baseline.
 *
 * @param carburetor - both read and written: stored branches are restored into it, live
 * branches are stringified on flush.
 * @param key - the storage key prefix; partition entries live at `key + "." + branch`.
 * @param storage - the storage adapter holding the partition entries.
 * @param options - the validated subset of persist options the layout needs.
 */
export const persistPartitions = <T extends object>(
    carburetor: ICarburetor<T>,
    key: string,
    storage: IStorageLike,
    options: TPersistOptions
): IPersistDisposer => {
    const {onError, coalesce, throttleMs} = options;
    const partitions = options.partitions as ReadonlyArray<string>;
    const branchKey = (branch: string): string => key + "." + branch;
    const wire = carburetor.toJSON();

    if (typeof wire !== "object" || wire === null || Array.isArray(wire)) {
        throw new Error("persist: partitions need a plain-object wire form (toJSON) with one key per branch");
    }
    const wireRecord = wire as Record<string, unknown>;
    partitions.forEach((branch: string) => {
        if (!Object.prototype.hasOwnProperty.call(wireRecord, branch)) {
            throw new Error('persist: partition "' + branch + '" is not a top-level key of the wire form');
        }
    });

    // Restore: stored branches replace the live ones; branches without a stored entry stay
    // as they are. With no partition entries at all, the legacy single entry is restored.
    const parsed: Record<string, unknown> = Object.create(null);
    const restored: string[] = [];
    // The last stored string per branch: identical writes to storage are skipped.
    const lastWritten: Record<string, string | undefined> = Object.create(null);
    let hasPartitionEntry = false;
    partitions.forEach((branch: string) => {
        let entry: string | null;
        try {
            entry = storage.getItem(branchKey(branch));
        } catch (error: unknown) {
            if (onError) {
                onError(error);
                entry = null;
            } else {
                throw error;
            }
        }
        if (entry === null) {
            return;
        }
        hasPartitionEntry = true;
        lastWritten[branch] = entry;
        try {
            parsed[branch] = JSON.parse(entry);
        } catch (error: unknown) {
            delete lastWritten[branch];
            discardStored(storage, branchKey(branch), error, onError);
            return;
        }
        restored.push(branch);
    });

    if (restored.length > 0) {
        const target: Record<string, unknown> = {...wireRecord};
        restored.forEach((branch: string) => {
            target[branch] = parsed[branch];
        });
        try {
            carburetor.restore(target as T);
        } catch (error: unknown) {
            if (partitions.length === 1) {
                // The only configured partition is the known culprit: report, then drop its
                // entry like a malformed one, so the next connection starts from defaults.
                const [branch] = partitions;
                delete lastWritten[branch];
                discardStored(storage, branchKey(branch), error, onError);
            } else {
                // Several partitions are configured: the guilty one is unknown, so no stored
                // entry is deleted — the next connection can retry once this is fixed.
                reportRestoreFailure(key, error, onError, 'the stored data is kept');
            }
        }
    } else {
        let legacy: string | null;
        let oldKey: string | undefined;
        try {
            legacy = storage.getItem(key);
            if (legacy === null && !hasPartitionEntry) {
                const fallback = readFallback(storage, options.previousKeys);
                legacy = fallback?.value ?? null;
                oldKey = fallback?.source;
            }
        } catch (error: unknown) {
            if (onError) {
                onError(error);
                legacy = null;
            } else {
                throw error;
            }
        }
        if (legacy !== null) {
            try {
                carburetor.restore(JSON.parse(legacy) as T);
                if (oldKey !== undefined) {
                    storage.setItem(key, JSON.stringify(carburetor));
                    storage.removeItem(oldKey);
                }
            } catch (error: unknown) {
                if (oldKey === undefined) {
                    discardStored(storage, key, error, onError);
                } else {
                    reportRestoreFailure(oldKey, error, onError, 'the stored data is kept');
                }
            }
        }
    }

    // Writes: each branch is stringified on its own, so a flush pays for the dirty
    // partitions only. The first flush seals the baseline by writing every branch.
    let lastSeenVersion = carburetor.getVersion();
    let lastWriteAt = 0;
    let sealed = false;
    const pending: Set<string> = new Set<string>();
    const failed: Set<string> = new Set<string>();
    let cancelTimer: (() => void) | undefined;
    let queued = false;
    let disposed = false;

    /** Writes one branch, keeping `lastWritten` truthful and failed attempts retryable.
     *
     * @param branch - the partition to stringify and store.
     */
    const writeBranchDirect = (branch: string): void => {
        let value: string | undefined;
        try {
            const current = carburetor.toJSON() as Record<string, unknown>;
            value = JSON.stringify(current[branch]);
        } catch (error: unknown) {
            // A serializer that fails now may work on the next attempt: the partition stays
            // failed, so the next dispatch, flush() or the disposer retries it even when a
            // sibling's successful write has since brought the shared version up to date.
            failed.add(branch);
            if (onError) {
                onError(error);
            } else {
                // Without a handler the failure still reaches setFailureHandler, in every build.
                diagnostics.reportFailure(error, 'persist');
            }
            return;
        }
        // Version seen: a branch whose write failed stays in `failed` and is retried by itself.
        lastSeenVersion = carburetor.getVersion();
        if (value === lastWritten[branch]) {
            failed.delete(branch);
            return;
        }
        try {
            if (value === undefined) {
                if (lastWritten[branch] !== undefined) {
                    storage.removeItem(branchKey(branch));
                    delete lastWritten[branch];
                }
                failed.delete(branch);
                return;
            }
            storage.setItem(branchKey(branch), value);
            lastWritten[branch] = value;
            lastWriteAt = storeLifecycle.now(carburetor);
            failed.delete(branch);
        } catch (error: unknown) {
            // The partition stays failed: the next dispatch (or the disposer) retries it.
            failed.add(branch);
            if (onError) {
                onError(error);
            } else {
                // Without a handler the failure still reaches setFailureHandler, in every build.
                diagnostics.reportFailure(error, 'persist');
            }
        }
    };

    /** Writes one branch, sealing the whole baseline on the first call.
     *
     * @param branch - the partition the notification named.
     */
    const writeBranch = (branch: string): void => {
        // A registration that refused to end keeps notifying: nothing is written after the disposer.
        if (disposed) return;
        if (!sealed) {
            sealed = true;
            partitions.forEach(writeBranchDirect);
            return;
        }
        if (failed.size === 0) {
            writeBranchDirect(branch);
            return;
        }
        // Retry every failed partition alongside the notified one; identical content is
        // skipped and a still-failing partition is reported once per attempt.
        const batch = new Set(failed);
        batch.add(branch);
        batch.forEach(writeBranchDirect);
    };
    const windowRemainder = (): number =>
        throttleMs === undefined ? 0 : Math.max(0, throttleMs - (storeLifecycle.now(carburetor) - lastWriteAt));

    /** Writes every dirty branch once the throttle window allows it. */
    const dispatch = (forced: boolean = false): void => {
        if (disposed || (pending.size === 0 && failed.size === 0)) {
            return;
        }
        const wait = forced ? 0 : windowRemainder();
        // A disposed store schedules nothing; what it still holds is written now.
        if (wait > 0 && !storeLifecycle.isDisposed(carburetor)) {
            cancelTimer ??= storeLifecycle.after(carburetor, wait, onTimer);
            return;
        }
        if (cancelTimer !== undefined) {
            cancelTimer();
            cancelTimer = undefined;
        }
        const batch = sealed
            ? Array.from(new Set([...pending, ...failed]))
            : partitions.slice();
        pending.clear();
        failed.clear();
        sealed = true;
        batch.forEach(writeBranchDirect);
    };

    const onTimer = (): void => {
        cancelTimer = undefined;
        dispatch();
    };

    /** Marks one branch for the next coalesced dispatch.
     *
     * @param branch - the partition a notification touched.
     */
    const markDirty = (branch: string): void => {
        if (disposed) {
            return;
        }
        pending.add(branch);
        if (!queued && cancelTimer === undefined) {
            queued = true;
            queueMicrotask(() => {
                queued = false;
                dispatch();
            });
        }
    };
    const drains = coalesce === false ? undefined : ((carburetor as ICarburetor<T> & {
        [CARBURETOR_PERSIST_DRAIN]?: Set<() => void>;
    })[CARBURETOR_PERSIST_DRAIN] ??= new Set<() => void>());
    const drain = (): void => dispatch(true);
    drains?.add(drain);
    const ids: string[] = [];
    // The id is chosen here, so a registration the source made before throwing is known too.
    let attempted = '';
    try {
        for (const branch of partitions) {
            attempted = getUid();
            ids.push(carburetor.subscribe(
                coalesce === false ? () => writeBranch(branch) : () => markDirty(branch),
                // Writes are recorded under the escaped path (`a~b` is `a~0b`), so the subscription
                // names the branch the way the engine does; the storage key keeps the name as given.
                {id: attempted, reads: new Set([joinPath('', branch)])}
            ));
        }
    } catch (error: unknown) {
        // No disposer reaches the caller: what was attached ends here, and nothing more is written.
        disposed = true;
        drains?.delete(drain);
        try {
            releaseEach([...ids, attempted], (id: string) => carburetor.unsubscribe(id));
        } catch (recovery: unknown) {
            reportRecoveryFailure(recovery, 'persist');
        }
        throw error;
    }
    // Undelivered or cancelled publications leave the storage behind; reconcile every
    // branch — identical ones skip their write, so this is cheap and exact. Failed
    // partitions are retried here even without new changes.
    const settle = (): void => {
        if (disposed) {
            return;
        }
        if (cancelTimer !== undefined) {
            cancelTimer();
            cancelTimer = undefined;
        }
        if (carburetor.getVersion() !== lastSeenVersion || failed.size > 0 || pending.size > 0) {
            pending.clear();
            sealed = true;
            partitions.forEach(writeBranchDirect);
        }
    };
    // The disposer and store disposal both end here, once.
    const close = (): void => {
        settle();
        disposed = true;
    };
    const release = storeLifecycle.onDispose(carburetor, close);
    const stop = ((): void => {
        release();
        drains?.delete(drain);
        // The last write goes out even when a registration refuses to end.
        try {
            releaseEach(ids, (id: string) => carburetor.unsubscribe(id));
        } finally {
            close();
        }
    }) as IPersistDisposer;
    stop.flush = settle;
    return stop;
};
