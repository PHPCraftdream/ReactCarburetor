import {globSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findBroadSuppressions} from './findBroadSuppressions.mjs';

/**
 * Keeps lint suppressions in shipped code narrow: one line, named rules, a stated reason. Tests, examples
 * and perf scenarios are free to switch a rule off for a file. Run from anywhere:
 * `node scripts/checks/suppressions/run.mjs`.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const files = globSync(['lib/src/**/*.{ts,tsx}', 'plugin/src/**/*.mts'], {cwd: root}).sort();
const problems = files.flatMap((file) => findBroadSuppressions(readFileSync(path.join(root, file), 'utf8'))
    .map(({line, problem}) => `  ${file.split(path.sep).join('/')}:${line} ${problem}`));

if (files.length === 0 || problems.length > 0) {
    console.error(files.length === 0
        ? 'Suppression check failed: no source files found'
        : `Suppression check failed:\n${problems.join('\n')}`);
    process.exit(1);
}

console.log(`Suppression check passed: ${files.length} files.`);
