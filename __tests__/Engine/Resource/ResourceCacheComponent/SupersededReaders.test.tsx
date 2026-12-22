import * as React from 'react';
import {act, render} from '@testing-library/react';
import {AntiHookComponent} from '@/Carburetor';
import {isCacheSupersededError} from '@/Carburetor/Resource/Cache/Reader/isCacheSupersededError';
import {useResourceValue} from '@/Interop';
import {TestCache} from '../ResourceCache/Helpers/TestCache';

/** A cache whose loader never answers: whatever settles a request here, the cache did. */
const makeCache = () => {
    const signals: AbortSignal[] = [];
    const cache = new TestCache<string, string>((_key, signal) => {
        signals.push(signal);

        return new Promise<string>(() => undefined);
    }, {ttl: Infinity});

    return {cache, signals};
};

describe('a request replaced by one that is superseded before it starts', () => {
    test('is told of its own cancellation, through any number of replacements', async () => {
        const {cache, signals} = makeCache();
        const first = cache.load('a');
        const second = cache.refresh('a');

        signals[1].addEventListener('abort', () => cache.setAnswer(['a'], 'saved'));
        const third = cache.refresh('a');

        for (const request of [first, second, third]) {
            const reason: unknown = await request.then(() => undefined, (error: unknown) => error);

            expect(isCacheSupersededError(reason, cache, request)).toBe(true);
        }
    });

    test.each(['class component', 'hook'])('raises no unhandled rejection in a %s reader', async kind => {
        const {cache, signals} = makeCache();

        class Title extends AntiHookComponent<object> {
            public render(): React.ReactNode {
                return <b>{this.useResource(cache, 'a').data ?? 'loading'}</b>;
            }
        }

        const Hooked = () => <b>{useResourceValue(cache, ['a'], view => view.data) ?? 'loading'}</b>;
        const unhandled: unknown[] = [];
        const observe = (reason: unknown): void => { unhandled.push(reason); };
        process.on('unhandledRejection', observe);
        try {
            let view!: ReturnType<typeof render>;

            await act(async () => { view = render(kind === 'hook' ? <Hooked/> : <Title/>); });
            expect(signals).toHaveLength(1);
            signals[0].addEventListener('abort', () => cache.setAnswer(['a'], 'saved'));

            await act(async () => {
                await expect(cache.refresh('a')).rejects.toMatchObject({name: 'AbortError'});
                await new Promise(done => setImmediate(done));
            });

            expect(view.container.textContent).toBe('saved');
            expect(unhandled).toEqual([]);
            view.unmount();
        } finally {
            process.removeListener('unhandledRejection', observe);
        }
    });
});
