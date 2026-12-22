import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * Keeps lint suppressions in shipped code narrow: one line, named rules, a stated reason. Tests, examples
 * and perf scenarios are free to switch a rule off for a file. The native linter reads the comments with its
 * parser (native/src/suppression/breadth.rs), so build it first. Run from anywhere:
 * `node scripts/checks/suppressions/run.mjs`.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const name = process.platform === 'win32' ? 'carburetor-lint.exe' : 'carburetor-lint';
const binary = [
    process.env.CARBURETOR_LINT_BIN,
    path.join(root, 'native/target/release', name),
    path.join(root, 'native/target/debug', name),
].find((candidate) => candidate && existsSync(candidate));

if (!binary) {
    console.error('Suppression check failed: build the linter first (cargo build --release in native/)');
    process.exit(2);
}

const {status} = spawnSync(binary, ['--check-suppressions', 'lib/src', 'plugin/src'], {cwd: root, stdio: 'inherit'});

process.exit(status ?? 2);
