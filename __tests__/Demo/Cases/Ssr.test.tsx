import {act} from 'react';
import {Root} from 'react-dom/client';
import {MockToDoClientAPI} from "@/ToDo/API/MockToDoClientAPI";
import {createTodoScope} from "@/ToDo/Scope/createTodoScope";
import {hydrateTodoPage} from "@/ToDo/Scope/Ssr/hydrateTodoPage";
import {renderTodoPage} from "@/ToDo/Scope/Ssr/renderTodoPage";
import {allByTestId, click, textOf, titles} from './support';

describe('demo cases: server rendering', () => {
    test('the payload carries the list, the filter and the status line alone', async () => {
        const {markup, payload} = await renderTodoPage(new MockToDoClientAPI());

        expect(markup).toContain('do lunch');
        expect(Object.keys(JSON.parse(payload)).sort()).toEqual(['filter', 'status', 'todos']);
    });

    test('the client hydrates the server markup without a mismatch and stays interactive', async () => {
        const {markup, payload} = await renderTodoPage(new MockToDoClientAPI());
        const container = document.createElement('div');

        container.innerHTML = markup;
        document.body.appendChild(container);

        const app = createTodoScope(new MockToDoClientAPI());
        let root: Root | undefined;

        // A mismatch is reported through console.error, which fails the test.
        await act(async () => {
            root = hydrateTodoPage(container, payload, app);
        });

        expect(titles(container)).toEqual(['do work #1', 'do lunch', 'do work #2', 'go home']);
        expect(textOf(container, 'app-renders')).toContain('list renders:');

        await act(async () => click(container, 'add-todo'));
        expect(allByTestId(container, 'todo-item').length).toEqual(5);

        await act(async () => root?.unmount());
        app.dispose();
        app.scope.dispose();
        container.remove();
    });
});
