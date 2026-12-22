import {act} from 'react';
import {waitFor} from '@testing-library/react';
import {allByTestId, byTestId, click, mountShell, textOf, type} from './support';

const minutes = (element: Element): number => Number(/≈ (\d+) min/.exec(element.textContent ?? '')?.[1]);

describe('demo cases: cached resources', () => {
    test('a saved estimate goes into the cached answer without a refetch', async () => {
        const {container, server, close} = await mountShell();

        click(container, 'todo-details-toggle');
        const before = minutes(byTestId(container, 'todo-details-body'));
        const answered = server.getData().answered;

        click(container, 'todo-details-add');
        await waitFor(() => expect(minutes(byTestId(container, 'todo-details-body'))).toEqual(before + 5));

        // One answer for the save itself; the hooks reader of the same entry sees it too.
        expect(server.getData().answered).toEqual(answered + 1);
        expect(textOf(container, 'hooks-estimate')).toEqual(before + 5 + ' min');

        click(container, 'todo-details-recalculate');
        await waitFor(() => expect(minutes(byTestId(container, 'todo-details-body'))).toEqual(before));

        close();
    });

    test('invalidating by condition refetches the long entries alone', async () => {
        const {container, server, api, close} = await mountShell();

        await act(() => api.addMinutes('workTodo5', 60));

        for (let row = 0; row < 4; row++) {
            click(container, 'todo-details-toggle', row);
        }

        await waitFor(() => {
            const bodies = allByTestId(container, 'todo-details-body');
            expect(bodies.filter((body) => body.textContent?.includes('min')).length).toEqual(4);
        });

        const long = allByTestId(container, 'todo-details-body').filter((body) => minutes(body) >= 30).length;
        const answered = server.getData().answered;

        expect(long).toBeGreaterThan(0);
        click(container, 'cache-invalidate-long');
        await waitFor(() => expect(server.getData().answered).toEqual(answered + long));

        close();
    });

    test('deleting a todo forgets its entry, and clear lets mounted readers load again', async () => {
        const {container, server, close} = await mountShell();

        click(container, 'todo-details-toggle', 1);
        await waitFor(() => expect(textOf(container, 'cache-size')).toEqual('cached: 2'));

        click(container, 'todo-delete', 1);
        await waitFor(() => expect(textOf(container, 'cache-size')).toEqual('cached: 1'));

        const answered = server.getData().answered;

        click(container, 'cache-clear');
        await waitFor(() => expect(server.getData().answered).toEqual(answered + 1));
        await waitFor(() => expect(textOf(container, 'hooks-estimate')).toContain('min'));

        close();
    });

    test('notes are read through Suspense', async () => {
        const {container, close} = await mountShell();

        click(container, 'todo-details-toggle');
        click(container, 'todo-notes-toggle');

        expect(textOf(container, 'notes-loading')).toContain('Loading');
        await waitFor(() => expect(textOf(container, 'todo-notes')).toContain('No notes yet'));

        close();
    });

    test('a failed suspended read reaches the boundary, and retry loads it', async () => {
        const {container, server, close} = await mountShell();
        const original = console.error;
        const logged: unknown[] = [];

        // React reports an error a boundary caught; that is the case under test.
        console.error = (...args: unknown[]) => {
            logged.push(args);
        };

        try {
            await act(async () => server.setFailNext(true));
            click(container, 'todo-details-toggle');
            click(container, 'todo-notes-toggle');

            await waitFor(() => expect(textOf(container, 'notes-error')).toContain('the server refused'));

            click(container, 'notes-retry');
            await waitFor(() => expect(textOf(container, 'todo-notes')).toContain('No notes yet'));
            expect(logged.length).toBeGreaterThan(0);
        } finally {
            console.error = original;
        }

        close();
    });

    test('a new query cancels the previous request, and an earlier answer comes from memory', async () => {
        const {container, server, close} = await mountShell();

        await act(async () => server.setLatency(20));
        const aborted = server.getData().aborted;

        type(container, 'search-input', 'do');
        type(container, 'search-input', 'do lunch');
        await waitFor(() => expect(textOf(container, 'search-matches')).toEqual('do lunch'));
        expect(server.getData().aborted).toEqual(aborted + 1);

        type(container, 'search-input', 'go');
        await waitFor(() => expect(textOf(container, 'search-matches')).toEqual('go home'));

        const answered = server.getData().answered;

        type(container, 'search-input', 'do lunch');
        expect(textOf(container, 'search-matches')).toEqual('do lunch');
        expect(server.getData().answered).toEqual(answered);

        close();
    });

    test('reload asks the server again, and a failed one keeps the list', async () => {
        const {container, close} = await mountShell();

        click(container, 'server-fail-next');
        click(container, 'list-reload');
        await waitFor(() => expect(textOf(container, 'list-status')).toContain('Load failed'));
        expect(allByTestId(container, 'todo-item').length).toEqual(4);

        click(container, 'list-reload');
        await waitFor(() => expect(textOf(container, 'list-status')).toContain('Synced'));

        close();
    });

    test('the server panel makes the next request fail, and a retry recovers', async () => {
        const {container, close} = await mountShell();

        click(container, 'server-fail-next');
        type(container, 'search-input', 'work');
        await waitFor(() => expect(textOf(container, 'search-status')).toContain('the server refused'));
        expect((byTestId(container, 'server-fail-next') as HTMLInputElement).checked).toEqual(false);

        click(container, 'search-retry');
        await waitFor(() => expect(textOf(container, 'search-matches')).toEqual('do work #1do work #2'));

        close();
    });
});
