import {diagnostics} from "../Diagnostics/DiagnosticsInstance";
import {describeFailure} from "../Diagnostics/Failures/describeFailure";
import {reportIsolated} from "../Diagnostics/Failures/reportIsolated";

// See DevelopmentFlag.ts: the literal member expression is what bundlers substitute.
declare const process: {env: {NODE_ENV?: string}};

/** Reports one deferred settlement failure outside production builds. */
const reportSettlementFailure = (error: unknown): void => {
    diagnostics.reportFailure(error, 'settlement');
    if (process.env.NODE_ENV !== 'production') {
        reportIsolated(
            'a computation threw while a wave was drained: ' +
            describeFailure(error) +
            '. The remaining deferred computations were settled anyway.'
        );
    }
};

/** Drain rounds one wave tolerates before it declares an infinite cascade. */
const MAX_DRAIN_ROUNDS = 1000;

/** Reports a cascade that never stopped producing deferred work; the rest of it was dropped. */
const reportDrainOverflow = (): void => {
    const error = new Error(
        'UpdateWave: exceeded ' + MAX_DRAIN_ROUNDS + ' drain rounds. A deferred computation keeps ' +
        'invalidating another — this is an infinite cascade; the remaining settlements were dropped.'
    );
    diagnostics.reportFailure(error, 'settlement');
    if (process.env.NODE_ENV !== 'production') {
        reportIsolated(error.message);
    }
};

/**
 * The scope of one notification pass. A write is delivered to its subscribers one by one,
 * and each delivery can cascade — a computed wakes its own subscribers inside the same
 * pass. An outer computed woken midway would read its other inputs before they have been
 * told about the write, so invalidation during a pass defers instead of settling, and the
 * end of the pass drains what accumulated until the cascades stop producing more.
 */
export class UpdateWave {
    /** How many passes are open; the deferred work drains only when this returns to zero. */
    protected depth: number = 0;
    /** Settlements deferred during the pass, keyed so a re-defer replaces the earlier one. */
    protected pending: Map<string, () => void> = new Map<string, () => void>();
    /** The drained round's map, reused so a drain allocates nothing per round. */
    protected spare: Map<string, () => void> = new Map<string, () => void>();

    /** Whether a notification pass is open. */
    public isActive(): boolean {
        return this.depth > 0;
    }

    /** Opens a pass; invalidations inside it are collected instead of settled. */
    public begin(): void {
        this.depth++;
    }

    /**
     * Closes a pass, then drains deferred work until the cascades stop producing more.
     *
     * The drain follows the store's notification policy: every settlement is isolated, so
     * one that throws costs neither the settlements after it their turn nor the work queued
     * while the drain runs — the loop keeps going until `pending` is empty. Failures are
     * reported once the drain finishes rather than re-thrown into whoever made the write,
     * and the depth is restored no matter how the drain went.
     *
     * A method, not an arrow field: every overridable member here is, so a subclass override
     * lands on the prototype instead of an own property shadowing it.
     */
    public end(): void {
        this.depth--;

        if (this.depth > 0) {
            return;
        }

        // The drain itself counts as inside the wave: settling one deferred computation
        // can invalidate another, which must defer again rather than settle mid-drain
        // with its other inputs not yet settled.
        this.depth = 1;

        try {
            // Allocated only once something actually throws — the overwhelming majority of
            // drains never do (mirrors Carburetor.notifyWrites' own failures array).
            let failures: unknown[] | undefined;
            let rounds = 0;

            while (this.pending.size > 0) {
                if (++rounds > MAX_DRAIN_ROUNDS) {
                    this.pending.clear();
                    reportDrainOverflow();

                    break;
                }

                const batch = this.pending;
                this.pending = this.spare;
                this.spare = batch;

                for (const settle of batch.values()) {
                    try {
                        settle();
                    } catch (error: unknown) {
                        (failures ??= []).push(error);
                    }
                }

                batch.clear();
            }

            failures?.forEach(reportSettlementFailure);
        } finally {
            this.depth = 0;
        }
    }

    /**
     * Remembers one deferred computation; a later invalidation replaces an earlier one.
     *
     * @param uid - the computation's id, the map key whose reuse replaces the earlier
     * settlement and leaves its callback unrun
     * @param settle - the callback end()'s drain invokes once the cascades stop; it is not
     * run at defer time
     */
    public defer(uid: string, settle: () => void): void {
        this.pending.set(uid, settle);
    }
}
