import {act, fireEvent, render} from '@testing-library/react';
import {afterEach, describe, expect, rstest, test} from '@rstest/core';
import {createTestClock} from '@react-carburetor/core/testing';
import {todoLabel, TodoLabel, todos} from '../../../../examples/readme/Computed/TodoLabel';
import {noticeStore, Toast, todoStore} from '../../../../examples/readme/Interop/Notices';
import {found, renameUser, team, users} from '../../../../examples/readme/Resources/SaveUser';
import {SearchBox} from '../../../../examples/readme/Resources/SearchBox';
import {UserCard} from '../../../../examples/readme/Resources/SuspendUser';
import {stopObserving, todos as observed} from '../../../../examples/readme/Tooling/Observe';
import {history, note} from '../../../../examples/readme/Tooling/Undo';
import {enableReactActEnvironment} from '../../../reactActEnvironment';

enableReactActEnvironment();

/** Answers every request by its URL and method. */
const stubServer = (answer: (url: string, init: RequestInit) => unknown): string[] => {
    const requests: string[] = [];

    rstest.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        requests.push(`${init.method ?? 'GET'} ${url}`);

        return new Response(JSON.stringify(answer(url, init)), {status: 200});
    });

    return requests;
};

describe('the examples of the README section "More by example"', () => {
    afterEach(() => {
        rstest.unstubAllGlobals();
    });

    test('one derived value per id is shared by its readers', () => {
        const {container} = render(<TodoLabel id="a1"/>);

        expect(container.textContent).toBe('[ ] Buy milk');
        expect(todoLabel('a1')).toBe(todoLabel('a1'));

        act(() => {
            todos.setData({items: {a1: {title: 'Buy milk', done: true}}});
        });
        expect(container.textContent).toBe('[x] Buy milk');
    });

    test('an event shows a notice that hides itself, and a newer one gets its full time', () => {
        const clock = createTestClock();

        clock.attach(noticeStore);
        const {getByRole} = render(<Toast/>);

        act(() => todoStore.add('milk'));
        expect(getByRole('status').textContent).toBe('Added milk');

        act(() => clock.advance(3000));
        act(() => todoStore.add('bread'));
        act(() => clock.advance(3000));
        expect(getByRole('status').textContent).toBe('Added bread');

        act(() => clock.advance(1000));
        expect(getByRole('status').textContent).toBe('');
    });

    test('a save installs its answer, updates the list and marks only the pages that show the user', async () => {
        const ada = {id: 'a1', name: 'Ada'};
        const bob = {id: 'b1', name: 'Bob'};
        const requests = stubServer((url, init) => {
            if (init.method === 'PUT') return {id: 'a1', name: 'Ada L.'};
            if (url === '/api/team') return [ada, bob];

            return url.includes('page=1') ? [ada] : [bob];
        });

        await team.load();
        await found.load('a', 1);
        await found.load('a', 2);
        requests.length = 0;
        await renameUser('a1', 'Ada L.');
        await users.load('a1');

        expect(requests).toEqual(['PUT /api/users/a1']);
        expect(users.suspend('a1').name).toBe('Ada L.');
        expect(team.suspend().map(user => user.name)).toEqual(['Ada L.', 'Bob']);
        expect(found.resolve('a', 1).view.stale).toBe(true);
        expect(found.resolve('a', 2).view.stale).toBe(false);
    });

    test('a suspended read shows the fallback, then the answer', async () => {
        stubServer(() => ({id: 'a1', name: 'Ada'}));
        const {container} = render(<UserCard id="a1"/>);

        expect(container.textContent).toBe('Loading…');
        await act(async () => {});
        expect(container.textContent).toBe('Ada');
    });

    test('a new query aborts the previous one', async () => {
        const signals: AbortSignal[] = [];

        rstest.stubGlobal('fetch', (url: string, {signal}: {signal: AbortSignal}) => {
            signals.push(signal);

            return url.endsWith('mi') ? new Promise(() => undefined)
                : Promise.resolve(new Response('["milk"]', {status: 200}));
        });
        const {getByRole} = render(<SearchBox/>);

        fireEvent.change(getByRole('searchbox'), {target: {value: 'mi'}});
        expect(getByRole('status').textContent).toBe('Searching…');
        await act(async () => {
            fireEvent.change(getByRole('searchbox'), {target: {value: 'milk'}});
        });

        expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
        expect(getByRole('status').textContent).toBe('milk');
    });

    test('undo and redo step through the change', () => {
        expect(note.getData().title).toBe('Buy bread');
        expect(history.undo()).toBe(true);
        expect(note.getData().title).toBe('Buy milk');
        history.disconnect();
    });

    test('a watched selection drives the document title', () => {
        observed.setData({activeCount: 3});
        expect(document.title).toBe('3 open');

        stopObserving();
        observed.setData({activeCount: 4});
        expect(document.title).toBe('3 open');
    });
});
