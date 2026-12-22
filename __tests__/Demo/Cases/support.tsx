import * as React from 'react';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {CarburetorProvider, IStorageLike} from "@/Carburetor";
import {MockToDoClientAPI} from "@/ToDo/API/MockToDoClientAPI";
import {ServerCarburetor} from "@/ToDo/Carburetors/Features/ServerCarburetor";
import {TodoShell} from "@/ToDo/Components/Shell/TodoShell";
import {createTodoScope} from "@/ToDo/Scope/createTodoScope";

export const byTestId = (container: Element, testId: string): HTMLElement => {
    return container.querySelector('[data-testid="' + testId + '"]') as HTMLElement;
};

export const allByTestId = (container: Element, testId: string): HTMLElement[] => {
    return Array.from(container.querySelectorAll('[data-testid="' + testId + '"]'));
};

export const textOf = (container: Element, testId: string): string => byTestId(container, testId)?.textContent ?? '';

export const click = (container: Element, testId: string, index: number = 0): void => {
    fireEvent.click(allByTestId(container, testId)[index]);
};

export const type = (container: Element, testId: string, value: string): void => {
    fireEvent.change(byTestId(container, testId), {target: {value}});
};

export const titles = (container: Element): string[] => {
    return allByTestId(container, 'todo-title').map((input) => (input as HTMLInputElement).value);
};

/** A storage whose contents a test can inspect. */
interface IMemoryStorage extends IStorageLike {
    items: Record<string, string>;
}

export const memoryStorage = (initial: Record<string, string> = {}): IMemoryStorage => {
    const items: Record<string, string> = {...initial};

    return {
        items,
        getItem: (key: string) => (key in items ? items[key] : null),
        setItem: (key: string, value: string) => {
            items[key] = value;
        },
        removeItem: (key: string) => {
            delete items[key];
        },
    };
};

/** The whole page under StrictMode, with a fake server a test can steer; resolves once it is idle. */
export const mountShell = async (storage?: IStorageLike) => {
    const server = new ServerCarburetor();
    const api = new MockToDoClientAPI(0, server);
    const app = createTodoScope(api, storage, server);
    const mounted = render(
        <React.StrictMode>
            <CarburetorProvider scope={app.scope}><TodoShell/></CarburetorProvider>
        </React.StrictMode>
    );
    const {container} = mounted;

    // The list, then the estimate the hooks panel asks for: nothing is in flight afterwards.
    await waitFor(() => expect(allByTestId(container, 'todo-item').length).toEqual(4));
    await waitFor(() => expect(textOf(container, 'hooks-estimate')).toContain('min'));

    const close = (): void => {
        mounted.unmount();
        app.dispose();
        app.scope.dispose();
    };

    return {...app, server, api, container, close};
};
