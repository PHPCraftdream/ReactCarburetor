import {fileURLToPath} from 'node:url';
import {buildGraph} from '../../../../scripts/checks/architecture/graph.mjs';
import {POLICY} from '../../../../scripts/checks/architecture/policy.mjs';
import {checkArchitecture, formatViolations, valueCycles} from '../../../../scripts/checks/architecture/rules.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));

describe('the library module graph', () => {
    const graph = buildGraph({root});

    test('covers the whole library and the demo app beside it', () => {
        expect(graph.size).toBeGreaterThan(200);
        expect(graph.get('lib/src/Carburetor/Store/Carburetor.ts')?.values)
            .toContain('lib/src/Carburetor/Store/Paths/SubscriberIndex.ts');
        expect([...graph.keys()].some((file) => file.startsWith('lib/src/ToDo/'))).toBe(true);
    });

    test('breaks none of the architecture rules', () => {
        // Run `node scripts/checks/architecture/run.mjs` for the same report with its chains.
        expect(formatViolations(checkArchitecture(graph, POLICY))).toBe('');
    });

    test('has no import cycle beyond the known ones, both of which are safe at load time', () => {
        expect(valueCycles(graph)).toEqual(POLICY.knownCycles.map((group) => [...group].sort()));
    });

    test('resolves every relative import to a file', () => {
        const unresolved = [...graph]
            .flatMap(([file, node]) => node.unresolved.map((specifier) => `${file} → ${specifier}`));

        expect(unresolved).toEqual([]);
    });
});
