import * as React from "react";
import {createRoot} from "react-dom/client";
import './styles.css';
import {CarburetorProvider, connectDevTools, diagnostics} from "./Carburetor/index";
import {describeFailure} from "./Carburetor/Store/Diagnostics/Failures/describeFailure";
import {MockToDoClientAPI} from "./ToDo/API/MockToDoClientAPI";
import {ServerCarburetor} from "./ToDo/Carburetors/Features/ServerCarburetor";
import {TodoShell} from "./ToDo/Components/Shell/TodoShell";
import {createTodoScope} from "./ToDo/Scope/createTodoScope";
import {hydrateTodoPage} from "./ToDo/Scope/Ssr/hydrateTodoPage";
import {noticesToken} from "./ToDo/Scope/Tokens/Features/noticesToken";
import {statusToken} from "./ToDo/Scope/Tokens/statusToken";
import {todoToken} from "./ToDo/Scope/Tokens/todoToken";

// A page a server rendered carries its state in this element.
const payload = document.getElementById('todo-state')?.textContent;

// A slow fake server, so the loading, cancel and refresh states are visible.
const server = new ServerCarburetor(400);
// A server-rendered page is hydrated without storage: what the server drew is what React must find.
const app = createTodoScope(
    new MockToDoClientAPI(400, server),
    payload ? undefined : window.localStorage,
    server
);
const todos = app.scope.get(todoToken);

// What persistence still holds back is written before the tab goes away.
window.addEventListener('pagehide', app.flush);

// watch() subscribes to exactly what the selector reads: the tab title follows the open
// count and nothing else, with no path string in sight. It returns the disposer that ends it.
const stopTitle = todos.watch(
    (data) => data.activeCount ?? 0,
    (next) => {
        document.title = next + ' open — Todo demo';
    }
);
window.addEventListener('pagehide', stopTitle);

// Misuse warnings are development-only anyway; the switch is shown here explicitly.
diagnostics.setEnabled(process.env.NODE_ENV !== 'production');

// A failure the engine isolated — a subscriber, a listener, an effect cleanup — reaches the app.
diagnostics.setFailureHandler((error, source) => {
    console.error(source, error);
    app.scope.get(noticesToken).push('Failure in ' + source + ': ' + describeFailure(error));
});

if (process.env.NODE_ENV !== 'production') {
    // A no-op without the Redux DevTools extension.
    connectDevTools({todos, status: app.scope.get(statusToken)}, {name: 'Todo demo'});
}

const rootElement = document.getElementById("root") as HTMLElement;

if (payload) {
    hydrateTodoPage(rootElement, payload, app);
} else {
    createRoot(rootElement).render(
        <React.StrictMode>
            <CarburetorProvider scope={app.scope}>
                <TodoShell/>
            </CarburetorProvider>
        </React.StrictMode>
    );
}
