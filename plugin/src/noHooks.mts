/** The hook policy on its own, for a config that does not extend the recommended preset, which has it too. */
export const NO_HOOKS: Readonly<Record<string, 'error' | 'warn' | 'off'>> = {
    'carburetor/no-react-hooks-in-components': 'error',
};
