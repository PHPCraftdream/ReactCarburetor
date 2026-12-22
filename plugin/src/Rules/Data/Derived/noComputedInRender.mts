import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/**
 * Create a computed once, outside render.
 *
 * Detection lives in the native crate (native/src/rules/data/derived/no_computed_in_render.rs),
 * which the plugin calls once per lint run. See docs/hazards.md, H38.
 */
export const noComputedInRender: IRule = nativeRule(
    'carburetor/no-computed-in-render',
    'Create a computed once, outside render.'
);
