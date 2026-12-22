import * as React from "react";
import {ScopedAntiHookComponent} from "../../../Carburetor/index";
import {todoToken} from "../../Scope/Tokens/todoToken";
import {viewsToken} from "../../Scope/Tokens/viewsToken";

/** The share of finished todos: a computed several components read, next to one field of the list. */
export class ProgressBadge extends ScopedAntiHookComponent {
    /** Reads the summary and `orderIds.length` alone, so editing a title does not re-render the badge. */
    public render() {
        const summary = this.useComputed(this.resolve(viewsToken).summary);
        const {orderIds} = this.useCarburetor(this.resolve(todoToken));

        return (
            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400" data-testid="progress-badge">
                {summary} of {orderIds.length}
            </span>
        );
    }
}
