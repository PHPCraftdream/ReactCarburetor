import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildGraph} from './graph.mjs';
import {POLICY} from './policy.mjs';
import {checkArchitecture, formatViolations} from './rules.mjs';

/**
 * Checks who depends on whom in `lib/src`: the engine entry stays free of React, the engine
 * layers stay below the React layer, runtime code does not load the testing helpers, the shipped
 * library does not reach out to the demo, tests or benchmarks, and no import cycle appears beyond
 * the known ones. Policy: `policy.mjs`. Run from anywhere: `node scripts/checks/architecture/run.mjs`.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const graph = buildGraph({root});
const violations = checkArchitecture(graph, POLICY);

if (violations.length > 0) {
    console.error(`Architecture check failed:\n${formatViolations(violations)}`);
    process.exit(1);
}

const size = (node) => node.values.size + node.types.size + node.dynamic.size;
const edges = [...graph.values()].reduce((sum, node) => sum + size(node), 0);

console.log(`Architecture check passed: ${graph.size} modules, ${edges} imports.`);
