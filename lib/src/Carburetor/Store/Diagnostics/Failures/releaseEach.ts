import {reportRecoveryFailure} from './reportRecoveryFailure';

/** Releases every item whatever any of them throws, then throws the first failure; the rest are reported.
 *
 * @param items - what is held.
 * @param release - lets go of one item.
 */
export const releaseEach = <T>(items: Iterable<T>, release: (item: T) => void): void => {
    let first: {error: unknown} | undefined;

    for (const item of items) {
        try {
            release(item);
        } catch (error: unknown) {
            if (first) reportRecoveryFailure(error, 'teardown');
            else first = {error};
        }
    }

    if (first) throw first.error;
};
