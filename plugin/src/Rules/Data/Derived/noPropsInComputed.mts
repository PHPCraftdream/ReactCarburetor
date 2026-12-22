import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/**
 * Props and state are not dependencies of a computed body.
 *
 * Detection lives in the native crate (native/src/rules/data/derived/no_props_in_computed.rs),
 * which the plugin calls once per lint run. See docs/hazards.md, H39.
 */
export const noPropsInComputed: IRule = nativeRule(
    'carburetor/no-props-in-computed',
    'Props and state are not dependencies of a computed body.'
);
