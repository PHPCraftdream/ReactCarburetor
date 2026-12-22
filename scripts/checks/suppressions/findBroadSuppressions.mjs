import {readComments} from './readComments.mjs';

/** A comment line that is a directive: its scope and everything after it. */
const DIRECTIVE = /^[\s/*]*(?:oxlint|eslint|carburetor)-disable(-next-line|-line)?(?![\w-])(.*)$/;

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
 * A directive passes when it covers one line, names its rules and says why after ` -- `. One quoted in a
 * string, a template literal or a regular expression is text, not a directive.
 *
 * @param source - text of one source file
 * @returns `{line, problem}` per offending directive, lines counted from 1
 */
export const findBroadSuppressions = (source) => {
    // Most files switch nothing off; they need not be read token by token.
    if (!source.includes('-disable')) return [];

    const {comments, unclosed} = readComments(source);
    const found = comments.flatMap(({line, text}) => {
        const problem = problemOf(text);

        return problem === undefined ? [] : [{line, problem}];
    });

    if (unclosed !== undefined) {
        found.push({line: unclosed, problem: 'opens a template literal that never closes; the rest was not read'});
    }

    return found;
};
