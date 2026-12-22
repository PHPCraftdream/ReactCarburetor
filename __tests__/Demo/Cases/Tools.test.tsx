import {waitFor} from '@testing-library/react';
import {todoToken} from "@/ToDo/Scope/Tokens/todoToken";
import {viewsToken} from "@/ToDo/Scope/Tokens/viewsToken";
import {allByTestId, click, mountShell, textOf, titles, type} from './support';

describe('demo cases: actions, keyed values and tracing', () => {
    test('duplicate writes several paths and publishes once', async () => {
        const {scope, container, close} = await mountShell();
        const todos = scope.get(todoToken);
        let published = 0;
        const id = todos.subscribe(() => {
            published++;
        });

        click(container, 'todo-duplicate');

        expect(titles(container).slice(0, 3)).toEqual(['do work #1', 'do work #1', 'do lunch']);
        expect(published).toEqual(1);

        todos.unsubscribe(id);
        close();
    });

    test('one computed per id serves whoever shows that id', async () => {
        const {scope, container, close} = await mountShell();
        const views = scope.get(viewsToken);

        expect(views.titleOf('workTodo1')).toBe(views.titleOf('workTodo1'));

        click(container, 'todo-details-toggle');
        expect(textOf(container, 'todo-details-title')).toEqual('do work #1');

        type(container, 'todo-title', 'do work #1 now');
        expect(textOf(container, 'todo-details-title')).toEqual('do work #1 now');

        close();
    });

    test('the trace names the paths that woke subscribers, and does not trace itself', async () => {
        const {container, close} = await mountShell();

        click(container, 'trace-enabled');
        type(container, 'todo-title', 'traced');

        await waitFor(() => expect(textOf(container, 'trace-entries')).toContain('items.workTodo1.title'));
        expect(allByTestId(container, 'trace-entries')[0].children.length).toBeLessThanOrEqual(8);

        close();
    });
});
