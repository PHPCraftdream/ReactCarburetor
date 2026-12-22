import {buildGraph} from '../../../../scripts/checks/architecture/graph.mjs';
import {POLICY} from '../../../../scripts/checks/architecture/policy.mjs';
import {checkArchitecture, formatViolations} from '../../../../scripts/checks/architecture/rules.mjs';
import {byCodeUnit, rulesOf, withRepo} from './support';

const NO_CYCLES: typeof POLICY = {...POLICY, knownCycles: []};
const check = (files: Record<string, string>, policy = NO_CYCLES) => withRepo(
    {'lib/src/Engine/index.ts': 'export {};\n', ...files},
    (root) => checkArchitecture(buildGraph({root}), policy),
);

describe('the engine entry point', () => {
    test('a clean tree has no violation', () => {
        expect(check({})).toEqual([]);
    });

    test('a missing entry file is a violation, not a silent pass', () => {
        const violations = withRepo(
            {'lib/src/other.ts': 'export {};\n'},
            (root) => checkArchitecture(buildGraph({root}), NO_CYCLES),
        );

        expect(rulesOf(violations)).toEqual(['engine-entry-exists']);
    });

    test('react reached through a barrel and an alias is reported with the whole chain', () => {
        const violations = check({
            'lib/src/Engine/index.ts': "export * from '@/Carburetor/Store/helper';\n",
            'lib/src/Carburetor/Store/helper.ts': "import {x} from '../Util';\nexport const y = x;\n",
            'lib/src/Carburetor/Util/index.ts': "import React from 'react';\nexport const x = React;\n",
        });

        expect(rulesOf(violations)).toEqual(['engine-entry-react-package']);
        expect(violations[0].chain).toEqual([
            'lib/src/Engine/index.ts',
            'lib/src/Carburetor/Store/helper.ts',
            'lib/src/Carburetor/Util/index.ts',
            'react',
        ]);
    });

    test('react-dom and a react subpath count, a package that only starts with react does not', () => {
        const violations = check({
            'lib/src/Engine/index.ts':
                "import 'react-dom/client';\nimport 'react/jsx-runtime';\nimport 'reactive-thing';\n",
        });

        expect(violations.map(({chain}) => chain[1]).sort(byCodeUnit))
            .toEqual(['react-dom/client', 'react/jsx-runtime']);
    });

    test('a type import of react is reported too: the declarations would need its types', () => {
        const violations = check({
            'lib/src/Engine/index.ts': "import type {ReactNode} from 'react';\n",
        });

        expect(rulesOf(violations)).toEqual(['engine-entry-react-package']);
    });

    test('a module of the React layer reached through the entry is reported', () => {
        const violations = check({
            'lib/src/Engine/index.ts': "export * from '@/Carburetor/Store/uses';\n",
            'lib/src/Carburetor/Store/uses.ts': "export * from '../Component/bind';\n",
            'lib/src/Carburetor/Component/bind.ts': 'export const bind = 1;\n',
        });

        expect(rulesOf(violations)).toContain('engine-entry-react-layer');
        expect(violations.find(({rule}) => rule === 'engine-entry-react-layer')?.chain).toEqual([
            'lib/src/Engine/index.ts',
            'lib/src/Carburetor/Store/uses.ts',
            'lib/src/Carburetor/Component/bind.ts',
        ]);
    });

    test('react imported by a module the entry does not reach is not its business', () => {
        expect(check({'lib/src/Carburetor/Component/AntiHookComponent/x.ts': "import 'react';\n"})).toEqual([]);
    });
});

describe('forbidden imports', () => {
    test('only the settlement module may make a cache cancellation', () => {
        const slot = 'lib/src/Carburetor/Resource/Slot/createCacheSupersededError.ts';
        const runtime = 'lib/src/Carburetor/Resource/Cache/State/Runtime';
        const files = {
            [slot]: 'export const createCacheSupersededError = 1;\n',
            [`${runtime}/requestSettlement.ts`]:
                "export * from '../../../Slot/createCacheSupersededError';\n",
            [`${runtime}/other.ts`]: "import '../../../Slot/createCacheSupersededError';\n",
        };
        const violations = check(files);

        expect(rulesOf(violations)).toEqual(['cache-supersession-error-owned-by-settlement']);
        expect(violations[0].chain).toEqual([`${runtime}/other.ts`, slot]);
    });

    test('an engine layer importing the hooks bridge is reported, by relative path or alias', () => {
        const violations = check({
            'lib/src/Carburetor/Store/a.ts': "import '../../Interop/hook';\n",
            'lib/src/Carburetor/Derived/b.ts': "import '@/Interop/hook';\n",
            'lib/src/Interop/hook.ts': 'export {};\n',
        });

        expect(rulesOf(violations)).toEqual(['engine-layers-stay-below', 'engine-layers-stay-below']);
        expect(violations.map(({chain}) => chain[0]).sort(byCodeUnit)).toEqual([
            'lib/src/Carburetor/Derived/b.ts',
            'lib/src/Carburetor/Store/a.ts',
        ]);
    });

    test('an engine layer may import the React-free parts of Component, and may name a type', () => {
        expect(check({
            'lib/src/Carburetor/Store/a.ts': "import '../Component/Scope/CarburetorScope';\n"
                + "import type {X} from '../Component/bind';\nimport type {T} from '../../Testing/t';\n",
            'lib/src/Carburetor/Component/Scope/CarburetorScope.ts': 'export {};\n',
            'lib/src/Carburetor/Component/bind.ts': 'export type X = {};\n',
            'lib/src/Testing/t.ts': 'export type T = {};\n',
        })).toEqual([]);
    });

    test('runtime code outside the engine layers may not load Testing, but may name its types', () => {
        const files = {
            'lib/src/Carburetor/Component/Scope/S.ts': "import {clock} from '../../../Testing/clock';\n",
            'lib/src/Testing/clock.ts': 'export const clock = 1;\n',
        };

        expect(rulesOf(check(files))).toEqual(['runtime-does-not-load-testing']);
        expect(check({
            ...files,
            'lib/src/Carburetor/Component/Scope/S.ts': "import type {Clock} from '../../../Testing/clock';\n",
        })).toEqual([]);
    });

    test('the testing helpers may load the runtime', () => {
        expect(check({
            'lib/src/Testing/helper.ts': "import '../Carburetor/Store/store';\nimport '../Interop/hook';\n",
            'lib/src/Carburetor/Store/store.ts': 'export {};\n',
            'lib/src/Interop/hook.ts': 'export {};\n',
        })).toEqual([]);
    });

    test('the shipped library may not reach the demo app, by value, type or dynamic import', () => {
        const violations = check({
            'lib/src/Carburetor/Store/a.ts': "import '../../ToDo/App';\n",
            'lib/src/Interop/b.ts': "import type {T} from '../ToDo/App';\n",
            'lib/src/Testing/c.ts': "const lazy = import('../ToDo/App');\n",
            'lib/src/ToDo/App.ts': 'export type T = {};\n',
        });

        expect(rulesOf(violations)).toEqual(Array(3).fill('shipped-stays-inside'));
    });

    test('the shipped library may not reach tests, benchmarks or scripts outside lib/src', () => {
        const violations = check({
            'lib/src/Carburetor/Store/a.ts':
                "import '../../../../__tests__/helper';\nimport '../../../../perf/run.mjs';\n",
            '__tests__/helper.ts': 'export {};\n',
            'perf/run.mjs': 'export {};\n',
        });

        expect(violations.map(({chain}) => chain[1]).sort(byCodeUnit))
            .toEqual(['__tests__/helper.ts', 'perf/run.mjs']);
    });

    test('the demo app may import anything, and the shipped dirs may import each other', () => {
        expect(check({
            'lib/src/ToDo/App.ts': "import '../Carburetor/Store/store';\nimport '../Testing/helper';\n",
            'lib/src/Carburetor/Store/store.ts': "import '../../Engine/index';\n",
            'lib/src/Testing/helper.ts': 'export {};\n',
        })).toEqual([]);
    });
});

describe('import cycles', () => {
    const cycle = {
        'lib/src/Carburetor/Store/a.ts': "import {b} from './b';\nexport const a = b;\n",
        'lib/src/Carburetor/Store/b.ts': "import {a} from '@/Carburetor/Store/a';\nexport const b = a;\n",
    };

    test('a new cycle is reported with a loop through it, whatever way the imports are spelled', () => {
        const violations = check(cycle);

        expect(rulesOf(violations)).toEqual(['no-new-import-cycles']);
        expect(violations[0].chain).toEqual([
            'lib/src/Carburetor/Store/a.ts',
            'lib/src/Carburetor/Store/b.ts',
            'lib/src/Carburetor/Store/a.ts',
        ]);
    });

    test('a cycle through a barrel of the same directory is found', () => {
        const violations = check({
            'lib/src/Carburetor/Store/index.ts': "export * from './impl';\n",
            'lib/src/Carburetor/Store/impl.ts': "import {x} from '.';\nexport const y = x;\n",
        });

        expect(rulesOf(violations)).toEqual(['no-new-import-cycles']);
    });

    test('type-only and dynamic links do not make a cycle', () => {
        expect(check({
            'lib/src/Carburetor/Store/a.ts': "import type {B} from './b';\nexport type A = {};\n",
            'lib/src/Carburetor/Store/b.ts': "import {type A} from './a';\nexport type B = {};\n",
            'lib/src/Carburetor/Store/c.ts': "export const c = () => import('./d');\n",
            'lib/src/Carburetor/Store/d.ts': "import {c} from './c';\nexport const d = c;\n",
        })).toEqual([]);
    });

    test('a listed cycle is allowed, a group that grew is not, and a group that is gone must be removed', () => {
        const listed = {
            ...POLICY,
            knownCycles: [['lib/src/Carburetor/Store/a.ts', 'lib/src/Carburetor/Store/b.ts']],
        };

        expect(check(cycle, listed)).toEqual([]);

        const grown = check({
            ...cycle,
            'lib/src/Carburetor/Store/b.ts': "import {c} from './c';\nexport const b = c;\n",
            'lib/src/Carburetor/Store/c.ts': "import {a} from './a';\nexport const c = a;\n",
        }, listed);

        expect(rulesOf(grown)).toEqual(['no-new-import-cycles']);
        expect(grown[0].message).toContain('has changed');

        const gone = check({'lib/src/Carburetor/Store/a.ts': 'export const a = 1;\n'}, listed);

        expect(rulesOf(gone)).toEqual(['no-new-import-cycles']);
        expect(gone[0].message).toContain('no longer exists');
    });

    test('a second cycle next to a listed one is still reported', () => {
        const listed = {
            ...POLICY,
            knownCycles: [['lib/src/Carburetor/Store/a.ts', 'lib/src/Carburetor/Store/b.ts']],
        };
        const violations = check({
            ...cycle,
            'lib/src/Carburetor/Store/x.ts': "import {y} from './y';\nexport const x = y;\n",
            'lib/src/Carburetor/Store/y.ts': "import {x} from './x';\nexport const y = x;\n",
        }, listed);

        expect(violations.map(({message}) => message)).toEqual(['a new import cycle of 2 modules']);
    });
});

describe('reporting', () => {
    test('a violation prints its rule, its message and its chain', () => {
        const text = formatViolations([
            {rule: 'some-rule', message: 'something is wrong', chain: ['a.ts', 'b.ts', 'react']},
        ]);

        expect(text).toBe('[some-rule] something is wrong\n    a.ts → b.ts → react');
    });
});
