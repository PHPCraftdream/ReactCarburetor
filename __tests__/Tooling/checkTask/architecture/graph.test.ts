import {buildGraph, isTypeOnlyClause, reach, specifiersOf} from '../../../../scripts/checks/architecture/graph.mjs';
import {byCodeUnit, withRepo} from './support';

const node = (root: string, file: string) => buildGraph({root}).get(file);

describe('the import graph: which statements are edges', () => {
    test('a static import, a re-export and a side-effect import are value edges', () => {
        expect(specifiersOf([
            "import {a} from './a';",
            "export * from './b';",
            "export {c} from './c';",
            "import './d';",
            "import e, {f} from './e';",
            "import * as g from './g';",
        ].join('\n'))).toEqual([
            {specifier: './a', kind: 'value'},
            {specifier: './b', kind: 'value'},
            {specifier: './c', kind: 'value'},
            {specifier: './e', kind: 'value'},
            {specifier: './g', kind: 'value'},
            {specifier: './d', kind: 'value'},
        ]);
    });

    test('import type, export type and all-type clauses are type edges', () => {
        const kinds = specifiersOf([
            "import type {A} from './a';",
            "import type D from './d';",
            "export type {B} from './b';",
            "import {type C, type E} from './c';",
            "export {type F} from './f';",
        ].join('\n')).map(({kind}) => kind);

        expect(kinds).toEqual(['type', 'type', 'type', 'type', 'type']);
    });

    test('a clause with one value name, a default name or an empty list is a value edge', () => {
        const kinds = specifiersOf([
            "import {type A, B} from './a';",
            "import D, {type A} from './d';",
            "import {} from './e';",
        ].join('\n')).map(({kind}) => kind);

        expect(kinds).toEqual(['value', 'value', 'value']);
    });

    test('a multi-line import is read as one statement', () => {
        expect(specifiersOf("import {\n    a,\n    type B,\n} from './a';\n")).toEqual([
            {specifier: './a', kind: 'value'},
        ]);
        expect(specifiersOf("import {\n    type A,\n    type B,\n} from './a';\n")).toEqual([
            {specifier: './a', kind: 'type'},
        ]);
    });

    test('a dynamic import is its own kind, and one in a comment line is nothing', () => {
        expect(specifiersOf("const m = await import('./lazy');\n// import('./nope')\n * import('./doc')\n"))
            .toEqual([{specifier: './lazy', kind: 'dynamic'}]);
    });

    test('words that look like imports in code are not edges', () => {
        expect(specifiersOf("export const o = {\n    from: 'x',\n};\nexport type T = {from: string};\n")).toEqual([]);
        expect(specifiersOf("export const a = 1;\nexport {a as b};\n")).toEqual([]);
    });

    test('isTypeOnlyClause reads the clause shapes', () => {
        expect(isTypeOnlyClause('{type A}')).toBe(true);
        expect(isTypeOnlyClause(' { type A , type B } ')).toBe(true);
        expect(isTypeOnlyClause('{type A, B}')).toBe(false);
        expect(isTypeOnlyClause('{}')).toBe(false);
        expect(isTypeOnlyClause('D, {type A}')).toBe(false);
        expect(isTypeOnlyClause('* as ns')).toBe(false);
        expect(isTypeOnlyClause('{A}')).toBe(false);
    });
});

describe('the import graph: where an edge points', () => {
    test('a relative path, an alias and an index barrel meet on the same modules', () => {
        const result = withRepo({
            'lib/src/A/index.ts': "export * from './impl';\n",
            'lib/src/A/impl.ts': 'export const impl = 1;\n',
            'lib/src/B/relative.ts': "import {impl} from '../A';\nexport const r = impl;\n",
            'lib/src/B/alias.ts': "import {impl} from '@/A';\nexport const a = impl;\n",
            'lib/src/B/direct.ts': "import {impl} from '@/A/impl';\nexport const d = impl;\n",
        }, (root) => {
            const graph = buildGraph({root});

            return ['relative', 'alias', 'direct']
                .map((name) => [...(graph.get(`lib/src/B/${name}.ts`)?.values ?? [])]);
        });

        expect(result[0]).toEqual(['lib/src/A/index.ts']);
        expect(result[1]).toEqual(['lib/src/A/index.ts']);
        expect(result[2]).toEqual(['lib/src/A/impl.ts']);
    });

    test('a file may be .ts, .tsx or .mts; declaration files are not nodes', () => {
        const graph = withRepo({
            'lib/src/a.ts': "import './b';\nimport './c';\nimport './d';\n",
            'lib/src/b.tsx': 'export const b = 1;\n',
            'lib/src/c.mts': 'export const c = 1;\n',
            'lib/src/d.d.ts': 'export declare const d: number;\n',
        }, (root) => buildGraph({root}));

        expect([...graph.keys()].sort(byCodeUnit)).toEqual(['lib/src/a.ts', 'lib/src/b.tsx', 'lib/src/c.mts']);
        expect(graph.get('lib/src/a.ts')?.unresolved).toEqual(['./d']);
    });

    test('a package is recorded with its kind, a value import winning over a type one', () => {
        const entry = withRepo({
            'lib/src/a.ts': [
                "import React from 'react';",
                "import type {ReactNode} from 'react';",
                "import type {Other} from 'only-types';",
                "const lazy = import('lodash');",
            ].join('\n'),
        }, (root) => node(root, 'lib/src/a.ts'));

        expect([...(entry?.packages ?? [])]).toEqual([
            ['react', 'value'],
            ['only-types', 'type'],
            ['lodash', 'dynamic'],
        ]);
    });

    test('an import that leaves the source tree is still an edge', () => {
        const entry = withRepo({
            'lib/src/a.ts': "import '../../perf/run.mjs';\nimport type {T} from '../../__tests__/t';\n",
            'perf/run.mjs': 'export {};\n',
            '__tests__/t.ts': 'export type T = {};\n',
        }, (root) => node(root, 'lib/src/a.ts'));

        expect([...(entry?.values ?? [])]).toEqual(['perf/run.mjs']);
        expect([...(entry?.types ?? [])]).toEqual(['__tests__/t.ts']);
    });

    test('reach follows value and dynamic edges by default and returns a shortest chain', () => {
        const chains = withRepo({
            'lib/src/entry.ts': "import './mid';\nimport './far';\nimport type {T} from './typed';\n",
            'lib/src/mid.ts': "import './far';\n",
            'lib/src/far.ts': "const lazy = import('./lazy');\n",
            'lib/src/lazy.ts': 'export {};\n',
            'lib/src/typed.ts': 'export type T = {};\n',
        }, (root) => reach(buildGraph({root}), 'lib/src/entry.ts'));

        expect(chains.get('lib/src/far.ts')).toEqual(['lib/src/entry.ts', 'lib/src/far.ts']);
        expect(chains.get('lib/src/lazy.ts')).toEqual(['lib/src/entry.ts', 'lib/src/far.ts', 'lib/src/lazy.ts']);
        expect(chains.has('lib/src/typed.ts')).toBe(false);
    });

    test('reach with the type kind follows type edges too', () => {
        const chains = withRepo({
            'lib/src/entry.ts': "import type {T} from './typed';\n",
            'lib/src/typed.ts': 'export type T = {};\n',
        }, (root) => reach(buildGraph({root}), 'lib/src/entry.ts', ['value', 'type']));

        expect([...chains.keys()]).toEqual(['lib/src/entry.ts', 'lib/src/typed.ts']);
    });
});
