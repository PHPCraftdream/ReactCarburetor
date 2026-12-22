import {Carburetor} from "../../../Carburetor/index";
import {ETheme} from "../../Models/Enums/ETheme";
import {ISettingsData} from "./Models";

const applyTheme = (draft: ISettingsData, theme: ETheme): void => {
    draft.theme = theme;
};

const flipCompact = (draft: ISettingsData): void => {
    draft.compact = !draft.compact;
};

/** Preferences of one user, persisted with a schema version. */
export class SettingsCarburetor extends Carburetor<ISettingsData> {
    /** Starts on the system colours and the roomy list. */
    constructor() {
        super({theme: ETheme.Auto, compact: false});
    }

    /**
     * Picks the colours.
     *
     * @param theme - what to use from now on
     */
    public setTheme = (theme: ETheme): void => {
        this.update(applyTheme, theme);
    };

    /** Switches between the roomy and the compact list. */
    public toggleCompact = (): void => {
        this.update(flipCompact);
    };
}
