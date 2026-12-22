import {carburetorToken} from "../../../../Carburetor/index";
import {NotificationCarburetor} from "../../../Carburetors/Features/NotificationCarburetor";

/** The expiring messages, one list per scope. */
export const noticesToken = carburetorToken(() => new NotificationCarburetor(), 'notices');
