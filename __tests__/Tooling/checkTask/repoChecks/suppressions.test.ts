import {findBroadSuppressions} from '../../../../scripts/checks/suppressions/findBroadSuppressions.mjs';

const problemsOf = (source: string): string[] =>
    findBroadSuppressions(source).map(({line, problem}: {line: number; problem: string}) => `${line}: ${problem}`);

describe('findBroadSuppressions', () => {
    test.each([
        '// oxlint-disable-next-line react/refs -- Not a UI ref.',
        '// carburetor-disable-next-line no-get-data-in-render, max-line-length -- One-shot read.',
        'call(); // eslint-disable-line no-console -- The one place that prints.',
        '/* oxlint-disable-next-line react/refs -- Not a UI ref. */',
        'const name = "oxlint-disable";',
        "const example = '// oxlint-disable';",
        'const example = "/* carburetor-disable-next-line */";',
        'const example = `// eslint-disable-line`; // the bare form',
        "const quoted = 'it\\'s // oxlint-disable';",
        "// oxlint-disable-next-line react/refs -- 'Quoted' and \"quoted\" words.",
        '// see carburetor-disable in the docs',
        '// oxlint-disabled is not a directive',
        '// oxlint-enable react/refs',
    ])('accepts %s', (source) => {
        expect(problemsOf(source)).toEqual([]);
    });

    test.each([
        ['// carburetor-disable no-get-data-in-render -- Reason.', 'covers the whole file'],
        ['/* oxlint-disable */', 'covers the whole file'],
        ['// oxlint-disable-next-line', 'silences every rule'],
        ['// oxlint-disable-next-line -- Reason.', 'silences every rule'],
        ['/* eslint-disable-line */', 'silences every rule'],
        ['// oxlint-disable-next-line react/refs', 'gives no reason'],
        ['// oxlint-disable-next-line react/refs --', 'gives no reason'],
        ['/* oxlint-disable-next-line react/refs -- */', 'gives no reason'],
        ["const text = 'a'; // oxlint-disable-line", 'silences every rule'],
        ['/* note */ /* oxlint-disable */', 'covers the whole file'],
        ['/* a */ call(); /* oxlint-disable-line */ // b', 'silences every rule'],
        // A quote or a backtick inside a regular expression opens nothing.
        ['const quote = /"/; /* oxlint-disable */ const text = "x";', 'covers the whole file'],
        ['const tick = /`/; // oxlint-disable-line', 'silences every rule'],
        ['const charClass = /[/\'"]*/; // oxlint-disable-line', 'silences every rule'],
        ['const found = () => /\\/*"/.test(path); // oxlint-disable-line', 'silences every rule'],
        ['return /\'/.test(text); // oxlint-disable-line', 'silences every rule'],
        ['html.replace(/>/g, \'&gt;\'); // oxlint-disable-line', 'silences every rule'],
        ['}\n/"/.test(text); // oxlint-disable-line', 'silences every rule'],
        // A division is not the start of one.
        ['const half = total / 2; /* oxlint-disable-line */ const third = total / 3;', 'silences every rule'],
        ['const a = (x) / 2; // oxlint-disable-line', 'silences every rule'],
        ['const b = y! / 2; // oxlint-disable-line', 'silences every rule'],
        ['const c = z[0] / 2; // oxlint-disable-line', 'silences every rule'],
        ['const d = i++ / 2; // oxlint-disable-line', 'silences every rule'],
        // JSX: neither a closing tag nor a self-closing one opens a regular expression.
        ['<b>{name}</b> {/* oxlint-disable */}', 'covers the whole file'],
        ['<Row value={x} /> {/* oxlint-disable */}', 'covers the whole file'],
        ['<Row\n    value={x}\n/> {/* oxlint-disable */}', 'covers the whole file'],
        ['<p>Don\'t</p> {/* oxlint-disable */}', 'covers the whole file'],
        // Code inside an interpolation is code.
        ['const a = `x ${/* oxlint-disable */ y} z`;', 'covers the whole file'],
        ['const a = `${{b: 1}.b}`; // oxlint-disable-line', 'silences every rule'],
    ])('reports %s', (source, problem) => {
        expect(problemsOf(source)).toEqual([expect.stringContaining(problem)]);
    });

    test.each([
        'const example = `\n    // oxlint-disable\n`;',
        'const example = `\n${value}\n/* oxlint-disable */\n`;',
        'const nested = `${`// oxlint-disable`} // oxlint-disable`;',
        'const escaped = `\\` // oxlint-disable`;',
        'const pattern = /\\/\\/ oxlint-disable/;',
    ])('takes a directive inside a literal for text: %j', (source) => {
        expect(problemsOf(source)).toEqual([]);
    });

    test('reads every line of a block comment', () => {
        const whole = [expect.stringMatching(/^2: covers the whole file/)];

        expect(problemsOf('/*\n    oxlint-disable\n*/')).toEqual(whole);
        expect(problemsOf('/**\n * oxlint-disable\n */')).toEqual(whole);
    });

    test('reports a template literal it cannot close instead of passing what it did not read', () => {
        const unclosed = expect.stringMatching(/^1: opens a template/);

        expect(problemsOf('const a = `open\n// oxlint-disable\n')).toEqual([unclosed]);
        expect(problemsOf('const a = `${b\n// oxlint-disable-line')).toEqual([
            expect.stringMatching(/^2: silences every rule/), unclosed,
        ]);
    });

    test('names the line of every offending directive, with either line ending', () => {
        const source = 'one();\r\n// oxlint-disable-next-line\ntwo();\n\n// oxlint-disable no-console\n';

        expect(problemsOf(source).map((problem) => problem.split(':')[0])).toEqual(['2', '5']);
    });
});
