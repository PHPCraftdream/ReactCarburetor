import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/**
 * Requires a blank line above the TSDoc block of a type, interface, enum, function, class,
 * variable or default export, unless it opens the file or a block.
 *
 * Detection lives in the native crate
 * (native/src/rules/style/tsdoc/require_blank_line_before_tsdoc/), which the JS plugin calls once per
 * lint run. The rule autofixes through the native bridge.
 */
export const requireBlankLineBeforeTsdoc: IRule = nativeRule(
    'carburetor/require-blank-line-before-tsdoc',
    'Requires a blank line above the TSDoc block of a declaration.',
    {fixable: 'code'}
);
