/**
 * Compares measured bundles with their budgets.
 *
 * A bundle far below its budget fails too: a ceiling nobody lowered lets the next change grow unseen.
 *
 * @param sizes - `{minified, gzip}` in bytes per bundle name
 * @param budgets - `{maxGzip}` in bytes per bundle name
 */
export const checkBudgets = (sizes, budgets) => {
    const SLACK = 0.9;
    const failures = [];
    const rows = Object.entries(budgets).map(([name, {maxGzip}]) => {
        const {minified, gzip} = sizes[name];

        if (gzip > maxGzip) {
            failures.push(`${name}: ${gzip} B gzip is over the budget of ${maxGzip} B`);
        } else if (gzip < maxGzip * SLACK) {
            failures.push(`${name}: ${gzip} B gzip is far below the budget of ${maxGzip} B; lower the budget`);
        }

        return `| ${name} | ${minified} | ${gzip} | ${maxGzip} |`;
    });

    return {
        table: ['| Bundle | Minified, B | Gzip, B | Budget, B |', '|---|---:|---:|---:|', ...rows].join('\n'),
        failures,
    };
};
