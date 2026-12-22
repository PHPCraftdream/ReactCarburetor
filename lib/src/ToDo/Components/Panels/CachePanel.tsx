import * as React from "react";
import {bind, IResourceEntry, ScopedAntiHookComponent, TReadonly} from "../../../Carburetor/index";
import {ITodoDetails} from "../../API/Models";
import {detailsToken} from "../../Scope/Tokens/detailsToken";
import {notesToken} from "../../Scope/Tokens/Features/notesToken";
import {PanelCard} from "../Shell/PanelCard";

/**
 * Whether an entry holds a long estimate.
 *
 * @param key - the entry's key, unused: the decision is about its data
 * @param entry - the cache entry
 */
const isLong = (key: unknown, entry: TReadonly<IResourceEntry<ITodoDetails>>): boolean => {
    return (entry.data?.estimateMinutes ?? 0) >= 30;
};

/** The details cache as a whole: how many entries it holds, and the bulk operations on it. */
export class CachePanel extends ScopedAntiHookComponent {
    /** Marks the long estimates stale; the ones on screen refetch themselves. */
    @bind
    public handleInvalidateLong(): void {
        this.resolve(detailsToken).invalidateWhere(isLong);
    }

    /** Drops every cached answer, details and notes. */
    @bind
    public handleClear(): void {
        this.resolve(detailsToken).clear();
        this.resolve(notesToken).clear();
    }

    /** Reads the set of keys alone, so a refetch of one entry does not re-render the panel. */
    public render() {
        const {entries} = this.useCarburetor(this.resolve(detailsToken));

        return (
            <PanelCard title="Details cache" testId="cache-panel">
                <div className="flex flex-wrap items-center gap-3">
                    <span data-testid="cache-size">cached: {Object.keys(entries).length}</span>
                    <button type="button" onClick={this.handleInvalidateLong} data-testid="cache-invalidate-long">
                        invalidate ≥ 30 min
                    </button>
                    <button type="button" onClick={this.handleClear} data-testid="cache-clear">
                        clear
                    </button>
                </div>
            </PanelCard>
        );
    }
}
