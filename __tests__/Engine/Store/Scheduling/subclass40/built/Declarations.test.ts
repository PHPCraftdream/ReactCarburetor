import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';

const root = process.cwd();

describe('R40-01 built subclass contract', () => {
    test('built store declarations expose exactly the protected whitelist', () => {
        const text = readFileSync(resolve(root, 'dist/esm/Carburetor/Store/Carburetor.d.mts'), 'utf8');
        const members = [...text.matchAll(/^\s+protected (?:get )?(\w+)/gm)]
            .map(match => match[1]).sort((a, b) => a.localeCompare(b));
        expect(members).toEqual([
            'after', 'data', 'didDispose', 'didSetData', 'draft', 'emit', 'emitSoon', 'emitUpdate', 'signal',
            'markAllChanged', 'preEmit', 'update',
        ].sort());
        expect(text).toMatch(/protected get data\(\): T;/);
        expect(text).not.toMatch(/set data\(/);
        expect(text).toMatch(/protected preEmit\([^)]*ReadonlySet<string>\)/);
        for (const name of ['commitState', 'touchDraft', 'recordWrite', 'rememberPublication']) {
            expect(text).not.toMatch(new RegExp(`^\\s+(?:protected )?${name}\\(`, 'm'));
        }
    });

    test('the complete built namespace contains no internal symbol groups', async () => {
        const api = await import('../../../../../../dist/esm/Carburetor/index.mjs');
        expect(Object.keys(api).sort()).toEqual([
            'AntiHookComponent', 'Carburetor', 'CarburetorChildScope', 'CarburetorContext', 'CarburetorHistory',
            'CarburetorProvider',
            'CarburetorScope', 'ComponentUpdateThrottle', 'Computed', 'Diagnostics', 'EDevToolsAction',
            'EDevToolsMessageType', 'EResourceStatus', 'ResourceCache', 'ResourceCarburetor',
            'ScopedAntiHookComponent', 'UpdateThrottle', 'bind', 'carburetorToken', 'computed', 'connectDevTools',
            'deepClone', 'diagnostics', 'getInitialResourceData', 'persist', 'resourceState', 'shallowEqual',
            'storeEffect', 'transaction', 'waitForUpdate', 'action', 'keyedComputed',
        ].sort());
    });

    test('built testing declarations expose only the supported helpers', () => {
        const text = readFileSync(resolve(root, 'dist/esm/Testing/index.d.mts'), 'utf8');
        const reexports = [...text.matchAll(/export\s*\{\s*([^}]+)\s*\}\s*from\s*['"][^'"]+['"]/g)]
            .flatMap(match => match[1].split(',').map(specifier => specifier.trim().split(/\s+as\s+/)[0]))
            .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        expect(reexports).toEqual(['createTestClock', 'createTestScope', 'flush']);
    });

    test('complete built testing namespace contains only the documented helpers', async () => {
        const testing = await import('../../../../../../dist/esm/Testing/index.mjs');
        expect(Object.keys(testing).sort()).toEqual(['createTestClock', 'createTestScope', 'flush']);
    });

    test('component prototype string names contain only documented APIs and lifecycle', async () => {
        const {AntiHookComponent} = await import('../../../../../../dist/esm/Carburetor/index.mjs');
        const names = new Set<string>();
        let prototype = AntiHookComponent.prototype;
        while (prototype && prototype.constructor.name !== 'Component') {
            for (const name of Object.getOwnPropertyNames(prototype)) {
                if (name !== 'constructor') names.add(name);
            }
            prototype = Object.getPrototypeOf(prototype);
        }
        expect([...names].sort()).toEqual(['componentDidMount', 'componentDidUpdate', 'componentWillUnmount',
            'connect', 'connectSelection', 'shouldComponentUpdate', 'unUseEffects', 'useCarburetor',
            'useComputed', 'useEffect', 'useEffects', 'useEvent', 'useResource', 'useStoreEffect',
            'suspendResource'].sort());
    });

    test('strict consumer fixture compiles against dist declarations', () => {
        execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--noEmit',
            '-p', resolve(root, '__tests__/Engine/Store/Scheduling/subclass40/built/tsconfig.json')],
        {cwd: root, stdio: 'pipe'});
    });
});
