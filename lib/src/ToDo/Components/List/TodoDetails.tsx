import * as React from "react";
import {bind, EResourceStatus, ScopedAntiHookComponent} from "../../../Carburetor/index";
import {describeFailure} from "../../../Carburetor/Store/Diagnostics/Failures/describeFailure";
import {detailsToken} from "../../Scope/Tokens/detailsToken";
import {environmentToken} from "../../Scope/Tokens/Features/environmentToken";
import {noticesToken} from "../../Scope/Tokens/Features/noticesToken";
import {notesToken} from "../../Scope/Tokens/Features/notesToken";
import {viewsToken} from "../../Scope/Tokens/viewsToken";
import {NotesBoundary} from "./NotesBoundary";
import {TodoNotes} from "./TodoNotes";

interface ITodoDetailsProps {
    id: string;
}

interface ITodoDetailsState {
    notes: boolean;
}

/** How much one click adds to an estimate. */
const STEP = 5;

const LOADING_NOTES = <p data-testid="notes-loading">Loading notes…</p>;

const BUTTON = 'rounded-md px-2 py-0.5 hover:bg-slate-200/70 dark:hover:bg-slate-700/60';

/**
 * One todo's server details from the ResourceCache: subscribed to this entry alone, fetched
 * after the commit when missing or stale, refreshed in place without flashing a spinner.
 */
export class TodoDetails extends ScopedAntiHookComponent<ITodoDetailsProps, ITodoDetailsState> {
    /** The notes are asked for only when opened. */
    public state: ITodoDetailsState = {notes: false};

    /** Refetches this entry; the old data stays on screen while it runs. */
    @bind
    public handleRefresh(): void {
        void this.resolve(detailsToken).refresh(this.props.id);
    }

    /** Saves a longer estimate and writes the server's number into the cached answer. */
    @bind
    public handleAddMinutes(): void {
        void this.addMinutes();
    }

    /** Asks the server to recalculate and installs the whole record it answers. */
    @bind
    public handleRecalculate(): void {
        void this.recalculate();
    }

    /** Shows or hides the notes. */
    @bind
    public handleToggleNotes(): void {
        this.setState({notes: !this.state.notes});
    }

    /** Lets the failed notes entry load again. */
    @bind
    public handleRetryNotes(): void {
        this.resolve(notesToken).invalidate(this.props.id);
    }

    /** updateAnswer: the new answer is built from the current one, with no refetch. */
    protected async addMinutes(): Promise<void> {
        const {id} = this.props;
        const cache = this.resolve(detailsToken);
        const {api} = this.resolve(environmentToken);
        const notices = this.resolve(noticesToken);

        try {
            const estimateMinutes = await api.addMinutes(id, STEP);

            cache.updateAnswer([id], (previous) => previous && {...previous, estimateMinutes});
        } catch (error) {
            notices.push('Estimate not saved: ' + describeFailure(error));
        }
    }

    /** setAnswer: the server answered the whole record, so it replaces the cached one. */
    protected async recalculate(): Promise<void> {
        const {id} = this.props;
        const cache = this.resolve(detailsToken);
        const {api} = this.resolve(environmentToken);
        const notices = this.resolve(noticesToken);

        try {
            cache.setAnswer([id], await api.recalculate(id));
        } catch (error) {
            notices.push('Not recalculated: ' + describeFailure(error));
        }
    }

    /** Reads the entry for this id; another id's answer does not re-render this panel. */
    public render() {
        const {id} = this.props;
        const entry = this.useResource(this.resolve(detailsToken), id);
        // One shared computed per id: it recomputes when this title changes, and only then.
        const title = this.useComputed(this.resolve(viewsToken).titleOf(id));

        let body: React.ReactNode;

        if (entry.status === EResourceStatus.Error) {
            body = 'Details failed: ' + entry.error;
        } else if (entry.data === undefined) {
            body = 'Loading details…';
        } else {
            body = '≈ ' + entry.data.estimateMinutes + ' min · checked '
                + new Date(entry.data.checkedAt).toLocaleTimeString()
                + (entry.refreshing ? ' · refreshing…' : '')
                + (entry.error ? ' · refresh failed: ' + entry.error : '');
        }

        return (
            <div className="px-5 pb-3 pl-13 text-xs text-slate-500 dark:text-slate-400" data-testid="todo-details">
                <p className="font-medium" data-testid="todo-details-title">{title}</p>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="flex-1" data-testid="todo-details-body">{body}</span>
                    {this.renderActions()}
                </div>
                {this.state.notes ? this.renderNotes() : null}
            </div>
        );
    }

    /** The buttons under the details. */
    protected renderActions() {
        return (
            <>
                <button type="button" onClick={this.handleAddMinutes} className={BUTTON} data-testid="todo-details-add">
                    +{STEP} min
                </button>
                <button
                    type="button"
                    onClick={this.handleRecalculate}
                    className={BUTTON}
                    data-testid="todo-details-recalculate"
                >
                    recalculate
                </button>
                <button
                    type="button"
                    onClick={this.handleRefresh}
                    className={BUTTON}
                    data-testid="todo-details-refresh"
                >
                    refresh
                </button>
                <button
                    type="button"
                    onClick={this.handleToggleNotes}
                    className={BUTTON}
                    data-testid="todo-notes-toggle"
                >
                    notes
                </button>
            </>
        );
    }

    /** The notes inside their own Suspense and error boundaries. */
    protected renderNotes() {
        return (
            <NotesBoundary onRetry={this.handleRetryNotes}>
                <React.Suspense fallback={LOADING_NOTES}>
                    <TodoNotes id={this.props.id}/>
                </React.Suspense>
            </NotesBoundary>
        );
    }
}
