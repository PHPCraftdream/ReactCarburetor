import {ResourceCache} from "../../../Carburetor/index";
import {ITodoNotes, IToDoServerAPI} from "../../API/Models";

/**
 * Notes per todo, read through Suspense; fresh for a minute.
 *
 * @param api - the client the notes load through
 */
export const createNotesCache = (api: IToDoServerAPI): ResourceCache<ITodoNotes, [id: string]> => {
    return new ResourceCache<ITodoNotes, [id: string]>(
        (id: string, signal: AbortSignal) => api.getTodoNotes(id, signal),
        {ttl: 60_000, maxEntries: 20}
    );
};
