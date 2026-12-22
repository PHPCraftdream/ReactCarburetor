import {defineConfig} from '@rsbuild/core';
import {pluginReact} from '@rsbuild/plugin-react';
import {pluginTypeCheck} from '@rsbuild/plugin-type-check';

export default defineConfig(({command}) => ({
    // Fast Refresh needs the dev server's runtime: a one-off development build, which the browser
    // smoke makes, would otherwise call $RefreshReg$ and find nothing there.
    plugins: [pluginReact({fastRefresh: command === 'dev'}), pluginTypeCheck()],
    source: {
        entry: {
            index: './src/index.tsx',
        },
    },
    html: {
        template: './public/index.html',
    },
    output: {
        distPath: {
            root: 'build',
        },
    },
}));
