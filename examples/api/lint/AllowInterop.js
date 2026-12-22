// #region doc
import tsParser from '@typescript-eslint/parser';
import carburetor from '@react-carburetor/core/lint';

export default [
    {
        ...carburetor.configs.recommended,
        files: ['src/**/*.{js,jsx,ts,tsx}'],
        languageOptions: {parser: tsParser},
    },
    {
        files: ['src/**/*.{js,jsx,ts,tsx}'],
        rules: {
            'carburetor/no-react-hooks-in-components': ['error', {allow: ['@react-carburetor/core/interop']}],
        },
    },
];
// #endregion doc
