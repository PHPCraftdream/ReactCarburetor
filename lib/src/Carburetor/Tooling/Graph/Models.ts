import {IWritePatch} from "../../Models/Paths";

/** State retained by one undo/redo call and its exact replay publication owner. */
export interface IReplayAttempt {
    owner: object;
    started: boolean;
    refused: boolean;
    reconcile: (() => void) | undefined;
}

/** One change recorded as the patches to invert it — the fast path (R16-07). */
export interface IPatchesEntry {
    kind: 'patches';
    /** The patches, in the order originally recorded; redo replays them forward. */
    patches: IWritePatch[];
}
/** One change the proxy could not describe, recorded as a full state either side of it. */
export interface ISnapshotEntry<T> {
    kind: 'snapshot';
    /** The state right before this change. */
    before: T;
    /** The state right after this change. */
    after: T;
    /** Whether each stored endpoint contains native state requiring whole-graph replay. */
    beforeExotic: boolean;
    afterExotic: boolean;
    /** Structural transitions may require adopting an owned endpoint instead of patching a draft. */
    replaceOnReplay: boolean;
}

export type THistoryEntry<T> = IPatchesEntry | ISnapshotEntry<T>;
