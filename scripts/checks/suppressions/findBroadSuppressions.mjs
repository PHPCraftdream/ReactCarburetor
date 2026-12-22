/**
 * What one line is made of, as far as directives care: a string literal, or a comment. Whichever starts first
 * wins, so a directive quoted in a string is not one. A line inside a template literal is still read as code;
 * that errs towards a report. TypeScript 7 offers its scanner only under `typescript/unstable`.
 */
const TOKEN = /(["'`])(?:\\.|(?!\1)[^\\])*\1|(\/\/.*|\/\*.*?(?:\*\/|$)|^\s*\*.*)/g;

/** A comment that is a directive: its scope and everything after it. */
const DIRECTIVE = /^\s*[/*]+\s*(?:oxlint|eslint|carburetor)-disable(-next-line|-line)?(?![\w-])(.*)$/;

const problemOf = (comment) => {
    const match = DIRECTIVE.exec(comment);

    if (!match) return undefined;

    const [, scope, rest] = match;
    const [rules, ...reason] = rest.replace(/\*\/.*$/, '').split(/\s--(?=\s|$)/);

    if (scope === undefined) return 'covers the whole file; use a -next-line directive';
    if (rules.trim() === '') return 'silences every rule; name the rule';
    if (reason.join('').trim() === '') return 'gives no reason; add one after " -- "';

    return undefined;
};

/**
 * Finds suppressions that hide more than one known, explained finding.
 *
 * A directive passes when it covers one line, names its rules and says why after ` -- `.
 *
 * @param source - text of one source file
 * @returns `{line, problem}` per offending directive, lines counted from 1
 */
export const findBroadSuppressions = (source) => source.split(/\r?\n/).flatMap((text, index) =>
    [...text.matchAll(TOKEN)].flatMap(([, , comment]) => {
        const problem = comment === undefined ? undefined : problemOf(comment);

        return problem === undefined ? [] : [{line: index + 1, problem}];
    }));
