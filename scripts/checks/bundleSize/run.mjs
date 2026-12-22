import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {rspack} from '@rsbuild/core';
import {checkBudgets} from './checkBudgets.mjs';

/**
 * Bundles what an application would import from the built package, minified and with React left
 * out, and fails when a bundle is over its budget in `budgets.json`. Needs `npm run build` first.
 *
 * A budget is a ceiling, not a target: raise one only together with the change that needs it.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const budgets = JSON.parse(readFileSync(new URL('./budgets.json', import.meta.url), 'utf8'));
const {exports: entryPoints} = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

/** The production ES module file the package serves for one import specifier. */
const productionFile = (specifier) => {
    const subpath = specifier.replace('@react-carburetor/core', '.');

    return path.join(root, entryPoints[subpath].import.production);
};

/** A module that imports the names and keeps them alive, so only unused code is dropped. */
const entrySource = (imports) => Object.entries(imports).map(([specifier, names], index) => {
    const file = JSON.stringify(productionFile(specifier));

    return names.includes('*')
        ? `import * as all${index} from ${file};\nglobalThis.kept${index} = all${index};\n`
        : `import {${names.join(', ')}} from ${file};\nglobalThis.kept${index} = [${names.join(', ')}];\n`;
}).join('');

const bundle = (entry, output) => new Promise((resolve, reject) => {
    rspack({
        mode: 'production',
        target: ['web', 'es2020'],
        context: root,
        entry: {bundle: entry},
        output: {path: output, filename: '[name].js'},
        externals: {react: 'React', 'react/jsx-runtime': 'ReactJsxRuntime'},
        performance: false,
        devtool: false,
    }, (error, stats) => {
        if (error) reject(error);
        else if (stats.hasErrors()) reject(new Error(stats.toString({all: false, errors: true})));
        else resolve(readFileSync(path.join(output, 'bundle.js')));
    });
});

const workdir = mkdtempSync(path.join(tmpdir(), 'carburetor-size-'));

try {
    const sizes = Object.fromEntries(await Promise.all(Object.entries(budgets).map(async ([name, {imports}]) => {
        const directory = path.join(workdir, name);
        const entry = path.join(directory, 'entry.mjs');

        mkdirSync(directory);
        writeFileSync(entry, entrySource(imports));

        const code = await bundle(entry, path.join(directory, 'out'));

        return [name, {minified: code.length, gzip: gzipSync(code, {level: 9}).length}];
    })));
    const {table, failures} = checkBudgets(sizes, budgets);

    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Bundle size\n\n${table}\n`);
    }
    if (failures.length > 0) {
        console.error(`Bundle size check failed:\n${failures.join('\n')}`);
        process.exitCode = 1;
    }
} finally {
    rmSync(workdir, {recursive: true, force: true});
}
