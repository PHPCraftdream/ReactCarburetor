import * as React from "react";
import {bind, EResourceStatus, ScopedAntiHookComponent} from "../../../Carburetor/index";
import {searchToken} from "../../Scope/Tokens/Features/searchToken";
import {PanelCard} from "../Shell/PanelCard";

interface ISearchPanelState {
    query: string;
}

/** A load replaced by the next keystroke may reject; the newer one carries on. */
const ignore = (): void => undefined;

/**
 * One found title.
 *
 * @param title - the title
 * @param index - its place; titles may repeat
 */
const renderMatch = (title: string, index: number) => <li key={index}>{title}</li>;

/** Search as you type over a ResourceCarburetor: the previous request is cancelled. */
export class SearchPanel extends ScopedAntiHookComponent<object, ISearchPanelState> {
    /** What the field holds is local state; the answer is shared data. */
    public state: ISearchPanelState = {query: ''};

    /** The search answer of this scope. */
    private readonly answer = this.connect(() => this.resolve(searchToken));

    /** Keeps the text and asks for it. */
    @bind
    public handleQuery(event: React.ChangeEvent<HTMLInputElement>): void {
        const query = event.target.value;

        this.setState({query});

        if (query !== '') {
            void this.resolve(searchToken).load(query).catch(ignore);
        }
    }

    /** Asks again after a failure. */
    @bind
    public handleRetry(): void {
        void this.resolve(searchToken).refresh(this.state.query).catch(ignore);
    }

    /** Shows the field and whatever is known about the query. */
    public render() {
        const {query} = this.state;

        return (
            <PanelCard title="Search the server" testId="search-panel">
                <input
                    value={query}
                    onChange={this.handleQuery}
                    placeholder="type to search"
                    className="w-full rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700"
                    data-testid="search-input"
                />
                {query === '' ? null : this.renderAnswer()}
            </PanelCard>
        );
    }

    /** Pending, failed, or the matches. */
    protected renderAnswer() {
        const {status, error, data} = this.answer;

        if (status === EResourceStatus.Error) {
            return (
                <p data-testid="search-status">
                    Search failed: {error}{' '}
                    <button type="button" onClick={this.handleRetry} data-testid="search-retry">
                        retry
                    </button>
                </p>
            );
        }

        if (status !== EResourceStatus.Success || data === undefined) {
            return <p data-testid="search-status">Searching…</p>;
        }

        return <ul data-testid="search-matches">{data.map(renderMatch)}</ul>;
    }
}
