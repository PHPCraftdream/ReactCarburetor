import carburetor from '../../../dist/lint/index.mjs';

export default [{
    plugins: {carburetor},
    rules: {
        'carburetor/no-react-hooks-in-components': ['error', {modules: ['*'], allow: ['react#useState', 'react#use']}],
    },
    files: ['**/*.jsx'],
    languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        parserOptions: {ecmaFeatures: {jsx: true}},
    },
}];
