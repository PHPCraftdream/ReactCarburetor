import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join, relative, sep} from 'node:path';

/**
 * Checks the structural rules CONTRIBUTING states, so they are enforced rather than remembered:
 *
 *   - at most seven entries per directory, files and subdirectories together;
 *   - at most 600 physical lines per code file;
 *   - a type exported next to anything else belongs in a type file: one named `Models.*` or living in
 *     a `Models/` directory. `index` barrels and test support files are exempt.
 *
 * All are about navigability, and all are easy to break by accident while adding a file. How many
 * values a file exports is the linter's question: `carburetor/one-export-per-file` in `.oxlintrc.json`.
 */
const ROOTS = [
    'lib/src', 'plugin/src', 'plugin/__fixtures__',
    '__tests__', 'native/src', 'native/tests', 'scripts', 'benchmarks', 'perf', 'npm', 'examples',
];
const STANDALONE_CODE_FILES = [
    'rslib.config.ts', 'rstest.config.ts', 'lib/rsbuild.config.ts', 'plugin/lint.d.ts',
];
// The export rule exists for library code. Examples may export several names — tests import
// them directly instead of going through facade objects.
const EXPORT_ROOTS = new Set(['lib/src', 'plugin/src', '__tests__']);
const MAX_ENTRIES = 7;
// Registries of the perf suite: one flat entry per benchmarked area, unbounded by design.
const FLAT_REGISTRIES = new Set(['perf/gates', 'perf/scenarios']);
// `examples/wrong` holds one directory per native lint rule id, plus `_unlinted` for hazards no
// rule catches yet; both names are dictated by the native examples test, so the count follows
// the rule registry rather than the seven-entry readability cap.
FLAT_REGISTRIES.add('examples/wrong');
// `native/src/rules` holds one directory per rule category plus `support`; the count follows the
// rule registry the way `examples/wrong` does, not the readability cap.
FLAT_REGISTRIES.add('native/src/rules');
// `npm` holds one directory per published package: the launcher and one platform package per
// supported platform, so the count follows the platform list rather than the readability cap.
FLAT_REGISTRIES.add('npm');
// `lib/src` holds one directory per package entry point (the library, the React-free engine, the hooks
// bridge, the testing helpers) next to the three root files of the demo app, so the count follows the
// entry-point list rather than the readability cap.
FLAT_REGISTRIES.add('lib/src');
const MAX_LINES = 600;
const TYPE_FILES = /^Models\.(ts|mts)$/;
const BARREL_FILES = /^index\.(ts|tsx|mts)$/;
const TEST_SUPPORT_FILES = /^(support|fixtures|helpers)\.(ts|tsx|mts)$/;
const SOURCE_FILES = /\.(ts|tsx|mts)$/;
const CODE_FILES = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|rs)$/;
const EXPORT_LINE = /^export\b/;
const TYPE_EXPORT_LINE = /^export\s+(declare\s+)?(type|interface)\b/;

const problems = [];

const checkLines = (file) => {
    const source = readFileSync(file, 'utf8');
    const lines = source.split(/\r?\n/).length - (source.endsWith('\n') ? 1 : 0);

    if (lines > MAX_LINES) {
        const where = relative('.', file).split(sep).join('/');

        problems.push(`${where}: ${lines} lines, at most ${MAX_LINES} allowed`);
    }
};

/** Whether a file exports a type next to anything else, which only a `Models` file may do. */
const mixesTypes = (file) => {
    const exported = readFileSync(file, 'utf8').split('\n').filter((line) => EXPORT_LINE.test(line));

    return exported.length > 1 && exported.some((line) => TYPE_EXPORT_LINE.test(line));
};

const walk = (directory, root) => {
    const entries = readdirSync(directory).filter((entry) => entry !== 'node_modules');

    const where = relative('.', directory).split(sep).join('/');

    if (entries.length > MAX_ENTRIES && !FLAT_REGISTRIES.has(where)) {

        problems.push(`${where}: ${entries.length} entries, at most ${MAX_ENTRIES} allowed`);
    }

    entries.forEach((entry) => {
        const full = join(directory, entry);

        if (statSync(full).isDirectory()) {
            walk(full, root);

            return;
        }

        if (CODE_FILES.test(entry)) {
            checkLines(full);
        }

        if (!EXPORT_ROOTS.has(root)) {
            return;
        }

        const inTypeDirectory = relative('.', directory).split(sep).includes('Models');
        const inTests = relative('.', directory).split(sep)[0] === '__tests__';

        if (!SOURCE_FILES.test(entry) || TYPE_FILES.test(entry) || BARREL_FILES.test(entry)
            || inTypeDirectory || (inTests && TEST_SUPPORT_FILES.test(entry))) {
            return;
        }

        if (mixesTypes(full)) {
            problems.push(`${relative('.', full).split(sep).join('/')}: a type exported beside another export, `
                + 'move it to Models.ts');
        }
    });
};

ROOTS.forEach((root) => walk(root, root));
STANDALONE_CODE_FILES.forEach(checkLines);

if (problems.length > 0) {
    console.error(`Layout check failed:\n  ${problems.join('\n  ')}`);
    process.exit(1);
}

console.log(`Layout check passed: at most ${MAX_ENTRIES} entries per directory, `
    + `${MAX_LINES} lines per code file, exported types in Models files.`);
