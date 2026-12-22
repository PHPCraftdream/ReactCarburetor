import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/**
 * Write a component that only displays its props as a function in memo.
 *
 * Detection lives in the native crate (native/src/rules/allocations/components/prefer_function_component.rs),
 * which the plugin calls once per lint run. See docs/hazards.md, H40.
 */
export const preferFunctionComponent: IRule = nativeRule(
    'carburetor/prefer-function-component',
    'Write a component that only displays its props as a function in memo.'
);
