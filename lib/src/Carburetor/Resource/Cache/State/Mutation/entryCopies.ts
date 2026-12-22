import {IResourceCacheData, IResourceEntry} from '../../../../Models/Resource';

/**
 * Which answer an entry object holds. A locked graph is written by publishing a copy of it, and the copy of an
 * entry holds the same answer as its original: both carry one token. An entry nobody copied has none.
 */
const answers = new WeakMap<object, object>();

export const entryCopies = {
    /**
     * Records that every entry of a copied graph holds the answer of the entry it was copied from. Call it
     * before anything new is put under a key of the copy.
     *
     * @param original - the graph that was copied.
     * @param copy - the detached copy about to replace it.
     */
    link: <T>(original: IResourceCacheData<T>, copy: IResourceCacheData<T>): void => {
        for (const key of Object.keys(copy.entries)) {
            const source = original.entries[key];
            let token = answers.get(source);

            if (token === undefined) {
                token = {};
                answers.set(source, token);
            }

            answers.set(copy.entries[key], token);
        }
    },

    /**
     * Whether two entry objects hold one answer: the same object, or a copy of it.
     *
     * @param current - the entry now under a key, if any.
     * @param seen - the entry read under that key before.
     */
    holdSame: <T>(current: IResourceEntry<T> | undefined, seen: IResourceEntry<T>): boolean => {
        if (current === seen) return true;

        const token = current === undefined ? undefined : answers.get(current);

        return token !== undefined && token === answers.get(seen);
    },
};
