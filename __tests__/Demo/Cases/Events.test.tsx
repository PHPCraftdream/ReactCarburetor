import {waitFor} from '@testing-library/react';
import {createTestClock, createTestScope} from "@/Testing";
import {noticesToken} from "@/ToDo/Scope/Tokens/Features/noticesToken";
import {allByTestId, click, mountShell, textOf} from './support';

const toastTexts = (container: Element): string => {
    return allByTestId(container, 'toast').map((toast) => toast.textContent).join('|');
};

describe('demo cases: events, effects and timers', () => {
    test('one-off events become messages that can be dismissed', async () => {
        const {container, close} = await mountShell();

        click(container, 'add-todo');
        expect(toastTexts(container)).toContain('Added a todo');

        click(container, 'todo-delete', 1);
        expect(toastTexts(container)).toContain('Removed “do work #1”');

        const shown = allByTestId(container, 'toast').length;

        click(container, 'toast-dismiss');
        expect(allByTestId(container, 'toast').length).toEqual(shown - 1);

        close();
    });

    test('a store effect over a computed announces that everything is done', async () => {
        const {container, close} = await mountShell();

        click(container, 'complete-all');

        await waitFor(() => expect(toastTexts(container)).toContain('Everything is done'));
        expect(toastTexts(container)).toContain('Completed 4 todos');
        expect(textOf(container, 'hooks-progress')).toEqual('100% done');

        close();
    });

    test('function components hear the same events', async () => {
        const {container, close} = await mountShell();

        click(container, 'add-todo');

        expect(textOf(container, 'hooks-added')).toEqual('added here: 1');

        close();
    });

    test('a message expires on the store\'s clock, and only four are kept', () => {
        const clock = createTestClock();
        const scope = createTestScope([], {clock});
        const notices = scope.get(noticesToken);

        notices.push('first');
        clock.advance(3999);
        expect(notices.getData().order.length).toEqual(1);
        clock.advance(1);
        expect(notices.getData().order.length).toEqual(0);

        for (let index = 0; index < 6; index++) {
            notices.push('message ' + index);
        }

        const {items, order} = notices.getData();

        expect(order.map((id) => items[id].text)).toEqual(['message 2', 'message 3', 'message 4', 'message 5']);

        scope.dispose();
    });
});
