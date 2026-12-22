import * as React from "react";
import {renderToString} from "react-dom/server";
import {CarburetorProvider} from "../../../Carburetor/index";
import {IToDoServerAPI} from "../../API/Models";
import {ServerCarburetor} from "../../Carburetors/Features/ServerCarburetor";
import {TodoShell} from "../../Components/Shell/TodoShell";
import {createTodoScope} from "../createTodoScope";
import {filterToken} from "../Tokens/filterToken";
import {statusToken} from "../Tokens/statusToken";
import {todoToken} from "../Tokens/todoToken";
import {undoToken} from "../Tokens/undoToken";
import {IRenderedPage} from "./Models";

/**
 * One request on a server: its own scope, the list loaded before the render (renderToString does
 * not await), and the state the client needs sent along with the markup.
 *
 * @param api - the client this request loads through
 * @param server - the fake server's controls; the client has to draw the same ones
 */
export const renderTodoPage = async (api: IToDoServerAPI, server?: ServerCarburetor): Promise<IRenderedPage> => {
    const {scope, dispose} = createTodoScope(api, undefined, server);

    try {
        const todos = scope.get(todoToken);
        todos.setData(await api.getTodoList());
        // As on the client: a list that came from the server is not something to undo.
        scope.get(undoToken).reset();

        const markup = renderToString(
            <CarburetorProvider scope={scope}>
                <TodoShell/>
            </CarburetorProvider>
        );
        const state = scope.dehydrate();
        const sent = [todoToken.id, filterToken.id, statusToken.id].map((id: string) => [id, state[id]]);
        // "<" is escaped so the payload cannot close the script element that carries it.
        const payload = JSON.stringify(Object.fromEntries(sent)).replace(/</g, '\\u003c');

        return {markup, payload};
    } finally {
        dispose();
        scope.dispose();
    }
};
