import {EResourceStatus} from '@/Carburetor/Models/Enums/EResourceStatus';
import {writableEntry} from '@/Carburetor/Resource/Cache/State/Mutation/writableEntry';
import {TestCache} from '../Helpers/TestCache';

interface IEntry {n: number}

describe('writableEntry', () => {
    test('while the root still holds the entry, every call answers the view resolved up front', () => {
        const entry: IEntry = {n: 1};
        const view: IEntry = {n: 1};
        const current = writableEntry({entries: {k: entry}}, {entries: {k: view}}, 'k', entry);

        expect(current()).toBe(view);
        expect(current()).toBe(view);
    });

    test('once the root holds another entry under the key, the draft is resolved again', () => {
        const entry: IEntry = {n: 1};
        const view: IEntry = {n: 1};
        const root = {entries: {k: entry} as Record<string, IEntry>};
        const draft = {entries: {k: view} as Record<string, IEntry>};
        const current = writableEntry(root, draft, 'k', entry);

        const replacement: IEntry = {n: 2};

        root.entries.k = replacement;
        draft.entries.k = replacement;

        expect(current()).toBe(replacement);
        expect(current()).not.toBe(view);
    });

    test('an entry removed from the root answers whatever the draft holds now', () => {
        const entry: IEntry = {n: 1};
        const root = {entries: {k: entry} as Record<string, IEntry>};
        const draft = {entries: {k: entry} as Record<string, IEntry>};
        const current = writableEntry(root, draft, 'k', entry);

        delete root.entries.k;
        delete draft.entries.k;

        expect(current()).toBeUndefined();
    });

    test('the view is taken from the draft once, when the resolver is made', () => {
        const entry: IEntry = {n: 1};
        const view: IEntry = {n: 1};
        const draft = {entries: {k: view} as Record<string, IEntry>};
        const current = writableEntry({entries: {k: entry}}, draft, 'k', entry);

        draft.entries.k = {n: 99};

        expect(current()).toBe(view);
    });
});

/** What an immutability library hands over: the root, the dictionary and every entry frozen. */
const deepFreeze = <V>(value: V): V => {
    if (value !== null && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }

    return value;
};

describe('a deeply frozen cache state installed while a request runs', () => {
    /** A cache whose request for `a` is running over a frozen state. */
    const frozenInFlight = () => {
        const calls: Array<{resolve: (value: string) => void; reject: (error: unknown) => void}> = [];
        const cache = new TestCache<string, string>(
            () => new Promise<string>((resolve, reject) => { calls.push({resolve, reject}); }), {ttl: Infinity}
        );
        const request = cache.load('a');

        cache.setData(deepFreeze(cache.snapshot()));

        return {cache, calls, request};
    };

    test('takes the answer', async () => {
        const {cache, calls, request} = frozenInFlight();

        calls[0].resolve('answer');
        await request;

        expect(cache.getEntry('a')).toMatchObject({status: EResourceStatus.Success, data: 'answer'});
    });

    test('takes the failure', async () => {
        const {cache, calls, request} = frozenInFlight();

        calls[0].reject(new Error('offline'));
        await request;

        expect(cache.getEntry('a')).toMatchObject({status: EResourceStatus.Error, error: 'offline'});
    });

    test('is left idle by an abort', () => {
        const {cache} = frozenInFlight();

        cache.abort('a');

        expect(cache.getEntry('a')).toMatchObject({status: EResourceStatus.Idle, refreshing: false});
    });

    test('keeps working once a copy of it was made: new keys, answers, invalidation and removal', async () => {
        const {cache, calls, request} = frozenInFlight();

        calls[0].resolve('answer');
        await request;
        const second = cache.load('b');
        calls[1].resolve('other');
        await second;
        cache.setData(deepFreeze(cache.snapshot()));
        cache.setAnswer(['a'], 'saved');
        const third = cache.load('c');
        calls[2].resolve('third');
        await third;
        cache.invalidate('b');
        cache.forget('a');

        expect(cache.getEntry('b')).toMatchObject({data: 'other', invalidated: true});
        expect(cache.getEntry('c')).toMatchObject({data: 'third'});
        expect(Object.keys(cache.getData().entries)).toEqual([cache.exposeKeyOf('b'), cache.exposeKeyOf('c')]);
    });
});
