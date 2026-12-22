import {carburetorToken} from "../../../../Carburetor/index";
import {createSearchResource} from "../../Caches/createSearchResource";
import {environmentToken} from "./environmentToken";

/** The search answer, one per scope. */
export const searchToken = carburetorToken(
    (scope) => createSearchResource(scope.get(environmentToken).api),
    'search'
);
