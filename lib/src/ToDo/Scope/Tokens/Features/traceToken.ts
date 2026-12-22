import {carburetorToken} from "../../../../Carburetor/index";
import {TraceCarburetor} from "../../../Carburetors/Features/TraceCarburetor";

/** The recorded wake-ups, one list per scope. */
export const traceToken = carburetorToken(() => new TraceCarburetor(), 'trace');
