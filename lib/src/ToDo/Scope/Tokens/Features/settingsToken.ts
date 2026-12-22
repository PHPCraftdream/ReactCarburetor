import {carburetorToken} from "../../../../Carburetor/index";
import {SettingsCarburetor} from "../../../Carburetors/Features/SettingsCarburetor";

/** The user's preferences, one per scope. */
export const settingsToken = carburetorToken(() => new SettingsCarburetor(), 'settings');
