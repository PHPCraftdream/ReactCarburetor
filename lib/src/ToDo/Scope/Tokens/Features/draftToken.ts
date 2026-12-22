import {carburetorToken} from "../../../../Carburetor/index";
import {DraftCarburetor} from "../../../Carburetors/Features/DraftCarburetor";
import {environmentToken} from "./environmentToken";

/** The dialog's draft. A child scope owns it; the environment comes from the parent. */
export const draftToken = carburetorToken(
    (scope) => new DraftCarburetor(scope.get(environmentToken).storage),
    'draft'
);
