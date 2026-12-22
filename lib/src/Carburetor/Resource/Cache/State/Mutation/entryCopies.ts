import {IResourceCacheData, IResourceEntry} from '../../../../Models/Resource';
import {cloneOwnedGraph} from '../../../../Store/Utils/Graph/cloneOwnedGraph';

/**
 * Which answer an entry object holds. A locked graph is written by publishing a copy of it, and the copy of an
 * entry holds the same answer as its original: both carry one token. An entry nobody copied has none.
 */
const answers = new WeakMap<object, object>();

/** The fields a request and its settlement write. */
const requestFields: Readonly<Record<string, true>> = {
    status: true, data: true, error: true, updatedAt: true,
    refreshing: true, invalidated: true, failed: true,
    isIdle: true, isPending: true, isSuccess: true, isError: true,
};
const requestFieldNames = Object.keys(requestFields);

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

    /**
     * Whether the root refuses a write view of its dictionary, as a deeply frozen state does: a proxy must
     * hand out a locked property as it is, so nothing under it can be written through `draft`.
     *
     * @param root - the cache data.
     */
    isRootLocked: (root: object): boolean => {
        const slot = Object.getOwnPropertyDescriptor(root, 'entries');

        return slot?.writable === false && slot.configurable === false;
    },

    /**
     * Opens the dictionary of a root that is being copied; every other property keeps its descriptor.
     *
     * @param root - the root being copied.
     * @param source - the object whose property is being copied.
     * @param field - the property.
     * @param descriptor - its descriptor on the way into the copy.
     */
    openRootSlot: (root: object, source: object, field: PropertyKey, descriptor: PropertyDescriptor): void => {
        if (source === root && field === 'entries') {
            descriptor.writable = true;
            descriptor.configurable = true;
        }
    },

    /**
     * A copy of the state in which an existing entry can be written, or nothing when it can be written in place.
     *
     * @param data - current root.
     * @param key - the entry's cache key.
     * @param entry - the entry now under that key.
     */
    forWrite: <T>(
        data: IResourceCacheData<T>, key: string, entry: IResourceEntry<T>
    ): IResourceCacheData<T> | undefined => {
        const entries = data.entries;
        const slot = Object.getOwnPropertyDescriptor(entries, key);
        // A field a non-extensible entry lacks cannot be added to it: JSON drops the undefined ones.
        const restricted = entryCopies.isRootLocked(data) || slot?.writable === false || slot?.configurable === false
            || requestFieldNames.some((field) => {
                const descriptor = Object.getOwnPropertyDescriptor(entry, field);
                return descriptor === undefined ? !Object.isExtensible(entry) : descriptor.writable === false;
            });
        if (!restricted) return undefined;

        const copy = cloneOwnedGraph(data, undefined, (source, field, descriptor) => {
            entryCopies.openRootSlot(data, source, field, descriptor);
            if (source === entries && field === key) {
                descriptor.writable = true;
                descriptor.configurable = true;
            } else if (source === entry && typeof field === 'string' && requestFields[field]) {
                descriptor.writable = true;
                descriptor.configurable = true;
            }
            return descriptor;
        }, 'operational');
        entryCopies.link(data, copy);
        return copy;
    },
};
