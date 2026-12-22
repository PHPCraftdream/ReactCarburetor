import {describeError} from './describeError';

/** The text an entry keeps for a rejected value; a value that refuses to be text still settles its request.
 *
 * @param error - the rejected value.
 * @returns the message, and what describing the value threw, when it did.
 */
export const describeRejection = (error: unknown): {message: string; thrown?: {error: unknown}} => {
    try {
        return {message: describeError(error)};
    } catch (descriptionError: unknown) {
        return {message: 'Carburetor: resource failed', thrown: {error: descriptionError}};
    }
};
