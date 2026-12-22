import {defineConfig} from '@rstest/core';
import path from 'node:path';

// The demo app in lib/ has its own node_modules with its own React copy, and the library
// sources live inside that folder. Without pinning, code imported from lib/src would get a
// second React instance whose hook dispatcher is always null.
const rootReact = path.resolve(process.cwd(), 'node_modules', 'react');
const rootReactDom = path.resolve(process.cwd(), 'node_modules', 'react-dom');

const shared = {
    globals: true,
    setupFiles: ['./__tests__/setupTests.ts'],
    include: ['__tests__/**/*.test.{ts,tsx}'],
    tools: {
        swc: {
            jsc: {
                transform: {
                    react: {
                        runtime: 'automatic' as const,
                    },
                },
            },
        },
    },
    resolve: {
        alias: {
            '@react-carburetor/core$': path.resolve(process.cwd(), 'lib/src/Carburetor/index.ts'),
            '@react-carburetor/core/engine': path.resolve(process.cwd(), 'lib/src/Engine/index.ts'),
            '@react-carburetor/core/interop': path.resolve(process.cwd(), 'lib/src/Interop/index.ts'),
            '@react-carburetor/core/testing': path.resolve(process.cwd(), 'lib/src/Testing/index.ts'),
            '@react-carburetor/core/lint': path.resolve(process.cwd(), 'plugin/lint.d.ts'),
            react$: rootReact,
            // The demo app renders on a server and hydrates: react-dom must be the same copy as react.
            'react-dom$': path.join(rootReactDom, 'index.js'),
            'react-dom/client$': path.join(rootReactDom, 'client.js'),
            'react-dom/server$': path.join(rootReactDom, 'server.js'),
        },
    },
};

export default defineConfig({
    // oxlint reserves a 6 GiB parser buffer per worker.
    pool: {type: 'forks', maxWorkers: 1},
    projects: [
        {
            ...shared,
            name: 'rules',
            testEnvironment: 'node',
            include: ['__tests__/Plugin/**/*.test.ts'],
        },
        {
            ...shared,
            name: 'runtime',
            testEnvironment: 'jsdom',
            exclude: ['__tests__/Plugin/**'],
        },
    ],
});
