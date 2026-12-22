import {nativeRule} from "#src/Utils/Native/nativeRule.mts";
import type {IRule} from "#src/Models.mts";

/** A component that needs a hook is an `AntiHookComponent`; covers `react` and the interop hooks. */
export const noReactHooksInComponents: IRule = nativeRule(
    'carburetor/no-react-hooks-in-components',
    'Write a component that needs a hook as an AntiHookComponent.'
);
