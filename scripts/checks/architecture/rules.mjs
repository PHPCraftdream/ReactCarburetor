import {reach} from './graph.mjs';

/**
 * The architecture rules, as functions of the graph and a policy. Each returns violations:
 * `{rule, message, chain}`, where `chain` is the path of modules that makes the problem findable
 * (`Engine → helper → react`), so the fix is a decision about one edge rather than a hunt.
 */

const FIELD = {value: 'values', type: 'types', dynamic: 'dynamic'};

/** Orders two strings by UTF-16 code unit, the order `Array.prototype.sort` uses without an argument. */
const byCodeUnit = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * What the engine entry point reaches: nothing of the React layer, and no import of react itself.
 *
 * @param graph - The graph `buildGraph` returned.
 * @param entry - The policy's `entry`: the file, the react package pattern and the layer pattern.
 */
export function entryReach(graph, entry) {
    const {file, reactPackage, reactLayerFile} = entry;

    if (!graph.has(file)) {
        return [{rule: 'engine-entry-exists', message: `the engine entry ${file} is not in the graph`, chain: [file]}];
    }

    const violations = [];

    // Type imports count too: a declaration that names a React type needs React's types installed.
    for (const [module, chain] of reach(graph, file, ['value', 'type', 'dynamic'])) {
        if (reactLayerFile.test(module)) {
            violations.push({
                rule: 'engine-entry-react-layer',
                message: `the engine entry reaches ${module}, which belongs to the React layer`,
                chain,
            });
        }

        for (const [specifier] of graph.get(module)?.packages ?? []) {
            if (reactPackage.test(specifier)) {
                violations.push({
                    rule: 'engine-entry-react-package',
                    message: `the engine entry reaches ${module}, which imports ${specifier}`,
                    chain: [...chain, specifier],
                });
            }
        }
    }

    return violations;
}

/**
 * Imports one file makes that the policy forbids outright.
 *
 * @param graph - The graph `buildGraph` returned.
 * @param edge - One entry of the policy's `edges`.
 */
export function forbiddenEdges(graph, edge) {
    const {id, why, from, to, onlyInto, kinds} = edge;
    const forbidden = (target) => (to === undefined ? !onlyInto.test(target) : to.test(target));
    const violations = [];

    for (const [file, node] of graph) {
        if (!from.test(file)) continue;

        for (const kind of kinds) {
            for (const target of node[FIELD[kind]]) {
                if (forbidden(target)) {
                    violations.push({rule: id, message: `${file} imports ${target}: ${why}`, chain: [file, target]});
                }
            }
        }
    }

    return violations;
}

/** The strongly connected groups of more than one module over value imports (Tarjan). */
export function valueCycles(graph) {
    const index = new Map();
    const low = new Map();
    const onStack = new Set();
    const stack = [];
    const found = [];
    let next = 0;

    const visit = (node) => {
        index.set(node, next);
        low.set(node, next);
        next++;
        stack.push(node);
        onStack.add(node);

        for (const target of graph.get(node)?.values ?? []) {
            if (!graph.has(target)) continue;

            if (!index.has(target)) {
                visit(target);
                low.set(node, Math.min(low.get(node), low.get(target)));
            } else if (onStack.has(target)) {
                low.set(node, Math.min(low.get(node), index.get(target)));
            }
        }

        if (low.get(node) !== index.get(node)) return;

        const group = [];
        let member;

        do {
            member = stack.pop();
            onStack.delete(member);
            group.push(member);
        } while (member !== node);

        if (group.length > 1) found.push(group.sort(byCodeUnit));
    };

    for (const node of graph.keys()) if (!index.has(node)) visit(node);

    return found.sort((left, right) => left[0].localeCompare(right[0]));
}

/**
 * One concrete loop through `members`, starting and ending at the first of them.
 *
 * @param graph - The graph `buildGraph` returned.
 * @param members - The modules of one import cycle, sorted.
 */
function loopThrough(graph, members) {
    const inside = new Set(members);
    const start = members[0];
    const parents = new Map([[start, undefined]]);
    const queue = [start];

    while (queue.length > 0) {
        const file = queue.shift();

        for (const target of graph.get(file).values) {
            if (!inside.has(target)) continue;

            if (target === start) {
                const loop = [file];

                for (let at = file; parents.get(at) !== undefined; at = parents.get(at)) loop.unshift(parents.get(at));

                return [...loop, start];
            }
            if (!parents.has(target)) {
                parents.set(target, file);
                queue.push(target);
            }
        }
    }

    return members;
}

const sameMembers = (left, right) => left.length === right.length && left.every((member, at) => member === right[at]);

/**
 * Import cycles over value imports, beyond the groups the policy lists by their exact members.
 *
 * @param graph - The graph `buildGraph` returned.
 * @param known - The policy's `knownCycles`: each cycle as the list of its members.
 */
export function cycleRule(graph, known) {
    const sorted = known.map((group) => [...group].sort(byCodeUnit));
    const found = valueCycles(graph);
    const violations = [];

    for (const group of found) {
        if (sorted.some((entry) => sameMembers(entry, group))) continue;

        const changed = sorted.find((entry) => entry.some((member) => group.includes(member)));

        violations.push({
            rule: 'no-new-import-cycles',
            message: changed === undefined
                ? `a new import cycle of ${group.length} modules`
                : `a known import cycle has changed: it now holds ${group.length} modules`,
            chain: loopThrough(graph, group),
        });
    }

    for (const entry of sorted) {
        if (found.some((group) => group.some((member) => entry.includes(member)))) continue;

        violations.push({
            rule: 'no-new-import-cycles',
            message: 'a known import cycle no longer exists: remove it from the policy',
            chain: entry,
        });
    }

    return violations;
}

/**
 * Every rule of the policy over one graph.
 *
 * @param graph - The graph `buildGraph` returned.
 * @param policy - The policy to check against, normally `POLICY`.
 */
export function checkArchitecture(graph, policy) {
    return [
        ...entryReach(graph, policy.entry),
        ...policy.edges.flatMap((edge) => forbiddenEdges(graph, edge)),
        ...cycleRule(graph, policy.knownCycles),
    ];
}

/** The violations as text: one headline per violation, its chain below. */
export function formatViolations(violations) {
    return violations.map(({rule, message, chain}) => `[${rule}] ${message}\n    ${chain.join(' → ')}`).join('\n');
}
