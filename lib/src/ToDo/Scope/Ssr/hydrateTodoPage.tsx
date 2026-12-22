import * as React from "react";
import {hydrateRoot, Root} from "react-dom/client";
import {CarburetorProvider} from "../../../Carburetor/index";
import {TodoShell} from "../../Components/Shell/TodoShell";
import {filterToken} from "../Tokens/filterToken";
import {statusToken} from "../Tokens/statusToken";
import {todoToken} from "../Tokens/todoToken";
import {undoToken} from "../Tokens/undoToken";
import {ITodoScope} from "../Models";

/**
 * Takes over markup a server rendered: the state is installed before React reads it, and the
 * restore is not something to undo.
 *
 * @param container - the element holding the server markup
 * @param payload - what renderTodoPage() sent
 * @param app - the client's own scope
 */
export const hydrateTodoPage = (container: Element, payload: string, app: ITodoScope): Root => {
    // The status store comes last: restoring the list writes it, and the server's value wins.
    app.scope.hydrate(JSON.parse(payload) as Record<string, unknown>, [todoToken, filterToken, statusToken]);
    app.scope.get(undoToken).reset();

    return hydrateRoot(
        container,
        <React.StrictMode>
            <CarburetorProvider scope={app.scope}>
                <TodoShell/>
            </CarburetorProvider>
        </React.StrictMode>
    );
};
