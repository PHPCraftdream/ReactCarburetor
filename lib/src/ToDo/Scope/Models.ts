import {CarburetorScope, IStorageLike, TDisposer} from "../../Carburetor/index";
import {IToDoServerAPI} from "../API/Models";
import {ServerCarburetor} from "../Carburetors/Features/ServerCarburetor";

export interface ITodoScope {
    scope: CarburetorScope;
    /** Stops everything the scope wired up outside React. */
    dispose: TDisposer;
    /** Writes now what persistence still holds back, for a page that is going away. */
    flush: () => void;
}

/** What the scope's factories need and no component owns. */
export interface ITodoEnvironment {
    api: IToDoServerAPI;
    server: ServerCarburetor;
    storage?: IStorageLike;
}
