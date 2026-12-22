/**
 * Who may depend on whom in `lib/src`. Paths are repo-relative with forward slashes.
 *
 * The shipped library is the four directories the package builds: `Carburetor` (the engine and
 * its React layer), `Engine` (the engine entry point), `Interop` (the hooks bridge) and `Testing`
 * (the testing entry point). `ToDo`, `index.tsx` and `global.d.ts` beside them are the demo app.
 */
const SHIPPED = /^lib\/src\/(?:Carburetor|Engine|Interop|Testing)\//;
const RUNTIME = /^lib\/src\/(?:Carburetor|Engine|Interop)\//;

/** The engine's own layers: stores, derived values, resources, tooling and the models between them. */
const ENGINE_LAYERS = /^lib\/src\/Carburetor\/(?:Store|Derived|Resource|Tooling|Models)\//;

/** The React layer, the hooks bridge and the optional entry points: nothing in the engine may load them. */
const ABOVE_THE_ENGINE = new RegExp('^lib/src/(?:Interop/|Testing/|Carburetor/index\\.ts$|Carburetor/Component/(?:'
    + 'AntiHookComponent/|ScopedAntiHookComponent|bind|Scope/Carburetor(?:Context|Provider|ChildScope)\\.))');

export const POLICY = {
    /**
     * What `react-carburetor/engine` may load. `Component/Connection` and
     * `Component/Scope/CarburetorScope` are React-free and part of the engine entry on purpose, so
     * only the files that really are the React layer are listed.
     */
    entry: {
        file: 'lib/src/Engine/index.ts',
        reactPackage: /^react(?:-dom)?(?:\/|$)/,
        reactLayerFile: new RegExp('Component/(?:AntiHookComponent|bind|ScopedAntiHookComponent)'
            + '|Scope/Carburetor(?:Context|Provider|ChildScope)'),
    },

    /**
     * One import is forbidden outright when `from` names its file and its target matches `to`, or,
     * for `onlyInto`, when the target is anything but a match.
     */
    edges: [
        {
            id: 'engine-layers-stay-below',
            why: 'the engine layers never import the React layer, the hooks bridge or the testing helpers',
            from: ENGINE_LAYERS,
            to: ABOVE_THE_ENGINE,
            kinds: ['value', 'dynamic'],
        },
        {
            id: 'cache-supersession-error-owned-by-settlement',
            why: 'a cancellation names the promise it cancels; only the settlement module may make one',
            from: /^lib\/src\/(?!Carburetor\/Resource\/Cache\/State\/Runtime\/requestSettlement\.ts$)/,
            to: /\/createCacheSupersededError\.ts$/,
            kinds: ['value', 'dynamic'],
        },
        {
            id: 'runtime-does-not-load-testing',
            why: 'the testing helpers are their own entry point; runtime code may name their types only',
            from: RUNTIME,
            to: /^lib\/src\/Testing\//,
            kinds: ['value', 'dynamic'],
        },
        {
            id: 'shipped-stays-inside',
            why: 'the shipped library must not depend on the demo app, tests, benchmarks, plugin or scripts',
            from: SHIPPED,
            onlyInto: SHIPPED,
            kinds: ['value', 'type', 'dynamic'],
        },
    ],

    /**
     * Import cycles over value imports that are allowed to exist, each as the exact set of its
     * members. Every member touches the others only inside functions, never while its own module
     * is being evaluated, which is what makes the cycle safe at load time. A new group, a member
     * added to a group or a group that has gone away fails the check: a count would let one
     * cycle be removed and another added unnoticed.
     */
    knownCycles: [
        [
            'lib/src/Carburetor/Component/Scope/CarburetorScope.ts',
            'lib/src/Carburetor/Component/Scope/ChildCarburetorScope.ts',
        ],
        [
            'lib/src/Carburetor/Store/Tracking/Aliases/NativeAliasIndex.ts',
            'lib/src/Carburetor/Store/Tracking/Aliases/NativeAliasReads.ts',
            'lib/src/Carburetor/Store/Tracking/Proxy/liveViews.ts',
        ],
    ],
};
