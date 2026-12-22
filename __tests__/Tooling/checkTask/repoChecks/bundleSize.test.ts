import {checkBudgets} from '../../../../scripts/checks/bundleSize/checkBudgets.mjs';

const budgets = {counter: {maxGzip: 1000}, everything: {maxGzip: 2000}};
const measured = (counter: number, everything: number) => ({
    counter: {minified: counter * 3, gzip: counter},
    everything: {minified: everything * 3, gzip: everything},
});

describe('checkBudgets', () => {
    test('passes bundles at and just below their budgets, and lists each one', () => {
        const {table, failures} = checkBudgets(measured(1000, 1900), budgets);

        expect(failures).toEqual([]);
        expect(table).toContain('| counter | 3000 | 1000 | 1000 |');
        expect(table).toContain('| everything | 5700 | 1900 | 2000 |');
    });

    test('names the bundle that is over its budget', () => {
        expect(checkBudgets(measured(1001, 1900), budgets).failures)
            .toEqual(['counter: 1001 B gzip is over the budget of 1000 B']);
    });

    test('asks to lower a budget that no longer holds anything back', () => {
        expect(checkBudgets(measured(1000, 1700), budgets).failures)
            .toEqual(['everything: 1700 B gzip is far below the budget of 2000 B; lower the budget']);
    });
});
