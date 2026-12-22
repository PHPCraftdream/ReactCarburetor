/**
 * Words for a thrown value; never throws, whatever was thrown.
 *
 * Anything can be thrown: a null-prototype object has no string form, a `message` getter or a
 * `toString` may throw in turn. The callers have work queued behind the report, so this is the one
 * place that turns a caught value into text.
 *
 * @param error - the thrown value
 */
export const describeFailure = (error: unknown): string => {
    try {
        return String(error instanceof Error ? error.message : error);
    } catch {
        try {
            return Object.prototype.toString.call(error);
        } catch {
            return 'a value that cannot be printed';
        }
    }
};
