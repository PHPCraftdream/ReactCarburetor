import {waitFor} from '@testing-library/react';
import {allByTestId, byTestId, click, memoryStorage, mountShell, textOf, titles, type} from './support';

const theme = (container: Element): string => (byTestId(container, 'settings-theme') as HTMLSelectElement).value;

const rowRenders = (container: Element): string[] => {
    return allByTestId(container, 'todo-renders').map((node) => node.textContent ?? '');
};

describe('demo cases: persistence and the dialog scope', () => {
    test('theme and density reach the document through store effects, rows untouched', async () => {
        const {container, close} = await mountShell();
        const before = rowRenders(container);

        type(container, 'settings-theme', 'dark');
        click(container, 'settings-compact');

        expect(document.documentElement.dataset.theme).toEqual('dark');
        expect(document.documentElement.dataset.density).toEqual('compact');
        expect(rowRenders(container)).toEqual(before);

        close();
    });

    test('settings survive a reload', async () => {
        const storage = memoryStorage();
        const first = await mountShell(storage);

        type(first.container, 'settings-theme', 'dark');
        first.flush();
        first.close();

        const second = await mountShell(storage);

        expect(theme(second.container)).toEqual('dark');

        second.close();
    });

    test('an entry of the first schema is migrated and moved to the current key', async () => {
        const storage = memoryStorage({'todo-demo:theme': JSON.stringify({dark: true})});
        const {container, close} = await mountShell(storage);

        expect(theme(container)).toEqual('dark');
        expect(JSON.parse(storage.items['todo-demo:settings'])).toEqual({
            __carburetorVersion: 2,
            data: {theme: 'dark', compact: false},
        });
        expect(storage.items['todo-demo:theme']).toEqual(undefined);

        close();
    });

    test('a corrupt entry is dropped and reported to the user', async () => {
        const storage = memoryStorage({'todo-demo:settings': 'not json'});
        const {container, close} = await mountShell(storage);

        expect(theme(container)).toEqual('auto');
        expect(textOf(container, 'toasts')).toContain('Storage:');

        close();
    });

    test('the draft survives closing its scope, and saving installs the notes without a load', async () => {
        const storage = memoryStorage();
        const {container, server, close} = await mountShell(storage);

        click(container, 'dialog-open');
        type(container, 'draft-title', 'write tests');
        type(container, 'draft-notes', 'line one\nline two');
        click(container, 'draft-cancel');
        click(container, 'dialog-open');

        expect((byTestId(container, 'draft-title') as HTMLInputElement).value).toEqual('write tests');

        const answered = server.getData().answered;

        click(container, 'draft-save');
        expect(titles(container)[0]).toEqual('write tests');
        // The saved notes, and the estimate of what became the first todo.
        await waitFor(() => expect(server.getData().answered).toEqual(answered + 2));

        click(container, 'todo-details-toggle');
        click(container, 'todo-notes-toggle');
        expect(textOf(container, 'todo-notes')).toEqual('line oneline two');

        click(container, 'dialog-open');
        expect((byTestId(container, 'draft-title') as HTMLInputElement).value).toEqual('');

        close();
    });
});
