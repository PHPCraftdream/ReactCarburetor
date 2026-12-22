import {ResourceCarburetor} from "../../../Carburetor/index";
import {IToDoServerAPI} from "../../API/Models";

/**
 * Search as you type: a new query aborts the request of the previous one, and a query typed
 * again within the ttl is served from memory.
 *
 * @param api - the client the search runs through
 */
export const createSearchResource = (api: IToDoServerAPI): ResourceCarburetor<string[], [query: string]> => {
    return new ResourceCarburetor<string[], [query: string]>(
        (query: string, signal: AbortSignal) => api.searchTitles(query, signal),
        {ttl: 30_000, maxEntries: 20}
    );
};
