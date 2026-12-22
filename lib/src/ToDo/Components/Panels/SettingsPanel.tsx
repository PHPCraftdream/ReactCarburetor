import * as React from "react";
import {bind, ScopedAntiHookComponent, TReadonly} from "../../../Carburetor/index";
import {ISettingsData} from "../../Carburetors/Features/Models";
import {ETheme} from "../../Models/Enums/ETheme";
import {settingsToken} from "../../Scope/Tokens/Features/settingsToken";
import {PanelCard} from "../Shell/PanelCard";

const selectTheme = (data: TReadonly<ISettingsData>): ETheme => data.theme;

const selectCompact = (data: TReadonly<ISettingsData>): boolean => data.compact;

/**
 * Puts the colours on the document.
 *
 * @param theme - the chosen theme; `auto` follows the system
 */
const applyTheme = (theme: ETheme): void => {
    const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
    const auto = systemDark ? ETheme.Dark : ETheme.Light;

    document.documentElement.dataset.theme = theme === ETheme.Auto ? auto : theme;
};

/**
 * Puts the list density on the document; CSS does the rest, so no component re-renders for it.
 *
 * @param compact - whether rows are tight
 */
const applyDensity = (compact: boolean): void => {
    document.documentElement.dataset.density = compact ? 'compact' : 'comfortable';
};

/** Theme and density, persisted with a schema version and applied by store effects. */
export class SettingsPanel extends ScopedAntiHookComponent {
    /** The settings store of this scope. */
    private readonly settings = this.connect(() => this.resolve(settingsToken));

    /** Follows the two settings without reading them in render for the effect's sake. */
    protected useEffects(): void {
        const settings = this.resolve(settingsToken);

        this.useStoreEffect('theme', settings, selectTheme, applyTheme);
        this.useStoreEffect('density', settings, selectCompact, applyDensity);
    }

    /** Picks the theme. */
    @bind
    public handleTheme(event: React.ChangeEvent<HTMLSelectElement>): void {
        this.resolve(settingsToken).setTheme(event.target.value as ETheme);
    }

    /** Switches the density. */
    @bind
    public handleCompact(): void {
        this.resolve(settingsToken).toggleCompact();
    }

    /** Reads both settings for the controls. */
    public render() {
        const {theme, compact} = this.settings;

        return (
            <PanelCard title="Settings" testId="settings-panel">
                <div className="flex flex-wrap items-center gap-3">
                    <label>
                        theme{' '}
                        <select value={theme} onChange={this.handleTheme} data-testid="settings-theme">
                            <option value={ETheme.Auto}>auto</option>
                            <option value={ETheme.Light}>light</option>
                            <option value={ETheme.Dark}>dark</option>
                        </select>
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={compact}
                            onChange={this.handleCompact}
                            data-testid="settings-compact"
                        />{' '}
                        compact list
                    </label>
                </div>
            </PanelCard>
        );
    }
}
