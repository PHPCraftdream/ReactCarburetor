/**
 * The words of a failure, whatever was thrown.
 *
 * @param error - what a request or a render threw
 */
export const describeError = (error: unknown): string => error instanceof Error ? error.message : String(error);
