import {globSync, readFileSync} from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../../..');
/** A caught value turned into text by hand: the ways this repository has written it so far. */
const HAND_MADE = /instanceof Error\s*\?|\bString\((?:error|reason|cause|failure)\)/;

describe('text of a caught value', () => {
    test('is made by describeFailure alone, so that a report cannot throw', () => {
        const offenders = globSync('lib/src/**/*.{ts,tsx}', {cwd: ROOT})
            .map(file => file.split(path.sep).join('/'))
            .filter(file => HAND_MADE.test(readFileSync(path.join(ROOT, file), 'utf8')))
            .sort();

        expect(offenders).toEqual([
            // The text stored in a failed resource; both callers handle a value that cannot be printed.
            'lib/src/Carburetor/Resource/Status/describeError.ts',
            'lib/src/Carburetor/Store/Diagnostics/Failures/describeFailure.ts',
        ]);
    });
});
