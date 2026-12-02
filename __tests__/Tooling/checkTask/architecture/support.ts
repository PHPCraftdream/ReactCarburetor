import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Runs `run` over a scratch repository holding `files` (repo-relative path → text) and removes it
 * afterwards, so a test can describe exactly the imports it is about.
 */
export const withRepo = <T>(files: Record<string, string>, run: (root: string) => T): T => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'carburetor-architecture-'));

    try {
        for (const [file, text] of Object.entries(files)) {
            const full = path.join(root, file);

            mkdirSync(path.dirname(full), {recursive: true});
            writeFileSync(full, text);
        }

        return run(root);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
};

/** Orders two strings by UTF-16 code unit, the order `sort()` uses without an argument. */
export const byCodeUnit = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** The rule ids of a list of violations, in order. */
export const rulesOf = (violations: {rule: string}[]): string[] => violations.map(({rule}) => rule);
