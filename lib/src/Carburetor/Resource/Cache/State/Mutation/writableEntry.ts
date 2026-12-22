/**
 * Resolves the writable view of one cache entry that may be replaced under its key while it is written.
 *
 * Taken once the entry is known to exist: while the root still holds that very entry, writes go
 * through the writable view that was resolved then; once the key holds another entry, every call
 * resolves it against the draft again. The root and the draft are the ones passed in: a replacement
 * of the whole root is not followed, and what is still to be written stays in the retired graph.
 *
 * @param root - the cache data as it stood when the entry was read.
 * @param draft - the writable view of the cache data.
 * @param key - the entry's cache key.
 * @param entry - the entry the caller read from `root`.
 * @returns a resolver to call before each write.
 */
export const writableEntry = <E extends object>(
    root: {entries: Record<string, E>},
    draft: {entries: Record<string, E>},
    key: string,
    entry: E
): (() => E) => {
    const target = draft.entries[key];

    return (): E => root.entries[key] === entry ? target : draft.entries[key];
};
