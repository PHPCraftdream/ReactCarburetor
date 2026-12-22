import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/** An array of masks; the native config checks what each mask says. */
const MASKS = {type: 'array', items: {type: 'string', minLength: 1}};

/**
 * A component that needs a hook is an `AntiHookComponent`; covers `react` and the interop hooks.
 *
 * `modules` says whose hooks are reported and `allow` exempts some of them, both by mask; the binary
 * applies them. See docs/rules.md, "Hook-free components".
 */
export const noReactHooksInComponents: IRule = nativeRule(
    'carburetor/no-react-hooks-in-components',
    'Write a component that needs a hook as an AntiHookComponent.',
    {
        schema: [{type: 'object', properties: {modules: MASKS, allow: MASKS}, additionalProperties: false}],
        forwardOptions: true,
    }
);
