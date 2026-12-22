import {ETheme} from "../../Models/Enums/ETheme";

/** Version 0 kept a single `dark` flag. */
const fromDarkFlag = (state: unknown): unknown => {
    const dark = (state as {dark?: unknown} | null)?.dark;

    return {theme: dark === true ? ETheme.Dark : dark === false ? ETheme.Light : ETheme.Auto};
};

/** Version 2 added the compact list. */
const addCompact = (state: unknown): unknown => ({...(state as object), compact: false});

/** The chain persist() runs over a stored entry older than the current schema. */
export const SETTINGS_MIGRATIONS: Record<number, (state: unknown) => unknown> = {
    1: fromDarkFlag,
    2: addCompact,
};
