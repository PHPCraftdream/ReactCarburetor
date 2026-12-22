/** Sticky patterns, each tried where the previous token ended. */
const COMMENT = /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)/y;
const STRING = /"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'/y;
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\//y;
const TEMPLATE_PART = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*(`|\$\{)?/y;
const WORD = /[\p{ID_Continue}$]+/uy;
const POSTFIX = /!|\+\+|--/y;

/** Words that a value follows, so a `/` after one opens a regular expression. */
const BEFORE_VALUE = new Set([
    'await', 'case', 'default', 'delete', 'do', 'else', 'in', 'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void',
    'yield',
]);

/**
 * The comments of a source file, one entry per line of each.
 *
 * Strings, template literals and regular expression literals are stepped over, so a comment opener inside one
 * is not one, and a quote or a backtick inside a regular expression opens nothing. Whether a `/` divides or
 * opens a regular expression is judged by the token before it, without parsing: TypeScript 7 offers no scanner
 * or parser for JavaScript outside `typescript/unstable`.
 *
 * @param source - text of one TypeScript or TSX file
 * @returns `{comments, unclosed}`: `{line, text}` per comment line, lines counted from 1, and the line of a
 * template literal that is never closed, which means the file was misread from there on
 */
export const readComments = (source) => {
    const comments = [];
    // One entry per open brace: the line its template started on for `${`, otherwise 0.
    const braces = [];
    let unclosed;
    let line = 1;
    let index = 0;
    // Whether the last token ends a value, which makes a `/` after it a division.
    let value = false;
    let last = '';

    const match = (pattern) => {
        pattern.lastIndex = index;

        return pattern.exec(source);
    };

    /** The rest of a template literal, up to its closing backtick or its next interpolation. */
    const template = (opened) => {
        index += 1;

        const [part, end] = match(TEMPLATE_PART);

        if (end === '${') braces.push(opened);
        if (end === undefined) unclosed = opened;

        value = end === '`';

        return index + part.length;
    };

    while (index < source.length) {
        const start = index;
        const character = source[index];
        const comment = match(COMMENT);
        let found;

        if (comment) {
            comment[0].split(/\r?\n/).forEach((text, offset) => comments.push({line: line + offset, text}));
            index += comment[0].length;
        } else if (character === '`') {
            index = template(line);
        } else if (character === '}' && braces.at(-1) > 0) {
            index = template(braces.pop());
        } else if ((found = match(STRING))) {
            index += found[0].length;
            value = true;
        } else if (!value && !(last === '}' && source[index + 1] === '>') && (found = match(REGEX))) {
            index += found[0].length;
            value = true;
        } else if ((found = match(WORD))) {
            index += found[0].length;
            value = !BEFORE_VALUE.has(found[0]);
        } else if (value && (found = match(POSTFIX))) {
            index += found[0].length;
        } else {
            index += 1;

            // A `/` opening a line after a block's closing brace starts a statement, not a division.
            if (character === '\n' && last === '}') value = false;

            if (!/\s/.test(character)) {
                if (character === '{') braces.push(0);
                if (character === '}') braces.pop();

                // After `<` or `>` a `/` belongs to a tag far more often than to a regular expression; only
                // the arrow is followed by one.
                value = character === '>' ? source[start - 1] !== '=' : ')]}<'.includes(character);
            }
        }

        const consumed = source.slice(start, index);

        if (!comment && !/\s/.test(character)) last = consumed.at(-1);

        line += consumed.split('\n').length - 1;
    }

    return {comments, unclosed: unclosed ?? braces.find((opened) => opened > 0)};
};
