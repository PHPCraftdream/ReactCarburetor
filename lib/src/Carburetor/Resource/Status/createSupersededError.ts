/** A request that never reached its loader rejects as cancelled instead of appearing successful. */
export const createSupersededError = (): Error => {
    const error = new Error('Resource request was superseded before it started');
    error.name = 'AbortError';
    return error;
};
