import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';

/**
 * The import graph of the source trees, from the text of the files alone.
 *
 * Parsing is line-anchored regular expressions, the way the checks this replaces did it: the
 * `typescript` package has no in-process API since version 7, and the repository's imports are one
 * statement each, starting in the first column. Every edge has a kind:
 *
 *   - `value`    a static import or re-export that survives the build, including `import './x'`;
 *   - `type`     `import type`, `export type`, and a clause whose every name is `type`-marked;
 *   - `dynamic`  `import('x')`, which loads lazily and is left out of cycles.
 *
 * A specifier that is not relative and not an alias names a package; it is recorded on the file,
 * never resolved. Paths are repo-relative with forward slashes everywhere.
 */

const SOURCE_FILE = /\.(?:ts|tsx|mts)$/;
const DECLARATION_FILE = /\.d\.(?:ts|mts)$/;
const EXTENSIONS = ['', '.ts', '.tsx', '.mts'];
const INDEXES = ['index.ts', 'index.tsx', 'index.mts'];
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'target']);

/** `import … from 'x'` and `export … from 'x'`, with the `type` modifier and the clause kept. */
const STATIC_FROM = /^(import|export)\s+(type\s+)?([^;'"]*?)\bfrom\s*(['"])([^'"\n]+)\4/gm;
const SIDE_EFFECT = /^import\s*(['"])([^'"\n]+)\1/gm;
const DYNAMIC = /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g;
const COMMENT_LINE = /^\s*(?:\/\/|\*|\/\*)/;

const toPosix = (value) => value.split(path.sep).join('/');

/** Whether a clause such as `{type A, type B}` imports or re-exports types only. */
export function isTypeOnlyClause(clause) {
    const braces = /^\s*(?:([\w$]+)\s*,\s*)?\{([^}]*)\}\s*$/.exec(clause);

    if (braces === null || braces[1] !== undefined) return false;

    const names = braces[2].split(',').map((name) => name.trim()).filter((name) => name !== '');

    return names.length > 0 && names.every((name) => /^type\s+[^\s,]/.test(name) && !/^type\s+as\b/.test(name));
}

/**
 * The kind of one `from` statement.
 *
 * @param typeModifier - The `type` word after `import` or `export`, when the statement has it.
 * @param clause - What sits between the keyword and `from`, such as `{a, type B}`.
 */
function fromKind(typeModifier, clause) {
    if (typeModifier !== undefined) return 'type';

    return isTypeOnlyClause(clause) ? 'type' : 'value';
}

/** Every module specifier a file names, with the kind of the edge it makes. */
export function specifiersOf(text) {
    const found = [];

    for (const match of text.matchAll(STATIC_FROM)) {
        found.push({specifier: match[5], kind: fromKind(match[2], match[3])});
    }
    for (const match of text.matchAll(SIDE_EFFECT)) found.push({specifier: match[2], kind: 'value'});

    const lines = text.split('\n');
    let offset = 0;
    const starts = lines.map((line) => {
        const start = offset;

        offset += line.length + 1;

        return start;
    });
    const lineOf = (position) => {
        let low = 0;
        let high = starts.length - 1;

        while (low < high) {
            const middle = Math.ceil((low + high) / 2);

            if (starts[middle] <= position) low = middle;
            else high = middle - 1;
        }

        return low;
    };

    for (const match of text.matchAll(DYNAMIC)) {
        if (!COMMENT_LINE.test(lines[lineOf(match.index)])) found.push({specifier: match[2], kind: 'dynamic'});
    }

    return found;
}

/** The files under `directory`, recursively, as absolute paths. */
function sourceFiles(directory) {
    return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(directory, entry.name);

        if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(full);

        return SOURCE_FILE.test(entry.name) && !DECLARATION_FILE.test(entry.name) ? [full] : [];
    });
}

/** The file a base path names: itself, with an extension, or a directory's index. */
function resolveBase(base) {
    const stripped = base.replace(/\.(?:m?js)$/, '');
    const candidates = [
        ...EXTENSIONS.map((extension) => base + extension),
        ...EXTENSIONS.slice(1).map((extension) => stripped + extension),
        ...INDEXES.map((index) => path.join(base, index)),
    ];

    return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
}

/**
 * Builds the graph of every source file under `sourceDirectories` (default `lib/src`) of `root`.
 * The result maps a repo-relative path to `{values, types, dynamic, packages, unresolved}`.
 *
 * `alias` maps a specifier prefix to the directory it stands for (`'@/'` → `'lib/src/'`), so an
 * alias, a relative path and a re-export through an index file land on the same node. A resolved
 * target outside the source directories is still an edge, to a node with no edges of its own, so
 * a rule can see a dependency that leaves the tree.
 */
export function buildGraph({root, sourceDirectories = ['lib/src'], alias = {'@/': 'lib/src/'}}) {
    const graph = new Map();
    const relative = (file) => toPosix(path.relative(root, file));

    const resolve = (from, specifier) => {
        for (const [prefix, directory] of Object.entries(alias)) {
            if (specifier.startsWith(prefix)) {
                return resolveBase(path.join(root, directory, specifier.slice(prefix.length)));
            }
        }

        return specifier.startsWith('.') ? resolveBase(path.resolve(path.dirname(from), specifier)) : undefined;
    };
    const prefixes = Object.keys(alias);
    const isInternal = (specifier) => specifier.startsWith('.')
        || prefixes.some((prefix) => specifier.startsWith(prefix));

    for (const directory of sourceDirectories) {
        for (const file of sourceFiles(path.join(root, directory))) {
            const node = {
                values: new Set(),
                types: new Set(),
                dynamic: new Set(),
                packages: new Map(),
                unresolved: [],
            };

            for (const {specifier, kind} of specifiersOf(readFileSync(file, 'utf8'))) {
                if (!isInternal(specifier)) {
                    const known = node.packages.get(specifier);

                    node.packages.set(specifier, known === 'value' || kind === 'value' ? 'value' : kind);
                    continue;
                }

                const target = resolve(file, specifier);

                if (target === undefined) node.unresolved.push(specifier);
                else node[kind === 'value' ? 'values' : kind === 'type' ? 'types' : 'dynamic'].add(relative(target));
            }

            graph.set(relative(file), node);
        }
    }

    return graph;
}

/**
 * Every module reachable from `entry` over the edges of `kinds`, each with the chain that reaches
 * it (breadth first, so the chain is a shortest one). Maps a module to the chain from the entry to
 * it, both included.
 *
 * @param graph - The graph `buildGraph` returned.
 * @param entry - The repo-relative path the walk starts from.
 * @param kinds - The edge kinds to follow: any of `value`, `type` and `dynamic`.
 */
export function reach(graph, entry, kinds = ['value', 'dynamic']) {
    const chains = new Map([[entry, [entry]]]);
    const queue = [entry];
    const fields = kinds.map((kind) => (kind === 'value' ? 'values' : kind === 'type' ? 'types' : 'dynamic'));

    while (queue.length > 0) {
        const file = queue.shift();

        for (const field of fields) {
            for (const target of graph.get(file)?.[field] ?? []) {
                if (chains.has(target)) continue;

                chains.set(target, [...chains.get(file), target]);
                queue.push(target);
            }
        }
    }

    return chains;
}
