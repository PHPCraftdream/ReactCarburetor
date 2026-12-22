/** A lint directive that opens a comment: linter, scope and everything after it on the line. */
const DIRECTIVE = /(?:\/\/|\/\*|^\s*\*)\s*(?:oxlint|eslint|carburetor)-disable(-next-line|-line)?(?![\w-])(.*)$/;

/**
 * Finds suppressions that hide more than one known, explained finding.
 *
 * A directive passes when it covers one line, names its rules and says why after ` -- `.
 *
 * @param source - text of one source file
 * @returns `{line, problem}` per offending directive, lines counted from 1
 */
export const findBroadSuppressions = (source) => source.split(/\r?\n/).flatMap((text, index) => {
    const match = DIRECTIVE.exec(text);

    if (!match) return [];

    const [, scope, rest] = match;
    const [rules, ...reason] = rest.replace(/\*\/.*$/, '').split(/\s--(?=\s|$)/);
    const line = index + 1;

    if (scope === undefined) return [{line, problem: 'covers the whole file; use a -next-line directive'}];
    if (rules.trim() === '') return [{line, problem: 'silences every rule; name the rule'}];
    if (reason.join('').trim() === '') return [{line, problem: 'gives no reason; add one after " -- "'}];

    return [];
});
