import {carburetorToken} from "../../../../Carburetor/index";
import {createNotesCache} from "../../Caches/createNotesCache";
import {environmentToken} from "./environmentToken";

/** Notes per todo. The factory resolves its API through the scope that creates it. */
export const notesToken = carburetorToken(
    (scope) => createNotesCache(scope.get(environmentToken).api),
    'notes'
);
