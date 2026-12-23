import type {ChangeEvent} from 'react';
import {AntiHookComponent, bind, ResourceCarburetor} from '@react-carburetor/core';

const ignore = (): void => undefined;

// #region search
const search = new ResourceCarburetor<string[], [string]>(async (query, signal) => {
    const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {signal});
    if (!response.ok) throw new Error(`Search failed: ${response.status}`);
    return response.json() as Promise<string[]>;
});

export class SearchBox extends AntiHookComponent {
    @bind
    private find(event: ChangeEvent<HTMLInputElement>): void {
        // Aborts the request of the previous keystroke; a query asked before is answered from memory.
        void search.load(event.target.value).catch(ignore);
    }

    public render() {
        const {isPending, error, data} = this.useCarburetor(search);

        return (
            <label>
                <input type="search" onChange={this.find}/>
                <output>{isPending ? 'Searching…' : error ?? data?.join(', ')}</output>
            </label>
        );
    }
}
// #endregion search
