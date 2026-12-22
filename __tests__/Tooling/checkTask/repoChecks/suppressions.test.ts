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
        [' * oxlint-disable', 'covers the whole file'],
    ])('reports %s', (source, problem) => {
        expect(problemsOf(source)).toEqual([expect.stringContaining(problem)]);
    });

    test('names the line of every offending directive, with either line ending', () => {
        const source = 'one();\r\n// oxlint-disable-next-line\ntwo();\n\n// oxlint-disable no-console\n';

        expect(problemsOf(source).map((problem) => problem.split(':')[0])).toEqual(['2', '5']);
    });
});
