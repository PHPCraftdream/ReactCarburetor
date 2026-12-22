import {CarburetorScope, IPersistDisposer, IStorageLike, persist, storeEffect} from "../../Carburetor/index";
import {describeFailure} from "../../Carburetor/Store/Diagnostics/Failures/describeFailure";
import {IToDoServerAPI} from "../API/Models";
import {MockToDoClientAPI} from "../API/MockToDoClientAPI";
import {ServerCarburetor} from "../Carburetors/Features/ServerCarburetor";
import {SETTINGS_MIGRATIONS} from "../Carburetors/Features/settingsMigrations";
import {TodoCarburetor} from "../Carburetors/TodoCarburetor";
import {UndoCarburetor} from "../Carburetors/UndoCarburetor";
import {TodoViews} from "../Derived/TodoViews";
import {createDetailsCache} from "./Caches/createDetailsCache";
import {ITodoScope} from "./Models";
import {detailsToken} from "./Tokens/detailsToken";
import {environmentToken} from "./Tokens/Features/environmentToken";
import {noticesToken} from "./Tokens/Features/noticesToken";
import {notesToken} from "./Tokens/Features/notesToken";
import {settingsToken} from "./Tokens/Features/settingsToken";
import {filterToken} from "./Tokens/filterToken";
import {statusToken} from "./Tokens/statusToken";
import {todoToken} from "./Tokens/todoToken";
import {undoToken} from "./Tokens/undoToken";
import {viewsToken} from "./Tokens/viewsToken";

/** A persistence that was never started: nothing to stop, nothing to write. */
const idle: IPersistDisposer = Object.assign(() => undefined, {flush: () => undefined});

/**
 * One app instance's stores: a scope per page (or per request, on a server), never module
 * singletons, so two mounted apps or two test cases cannot share state.
 *
 * @param api - the client the app loads through
 * @param storage - where the filter and the settings survive a reload; left out, nothing is kept
 * @param server - the control panel of the fake server, the same one the API was built with
 */
export const createTodoScope = (
    api: IToDoServerAPI = new MockToDoClientAPI(),
    storage?: IStorageLike,
    server: ServerCarburetor = new ServerCarburetor()
): ITodoScope => {
    const scope = new CarburetorScope();

    scope.set(environmentToken, {api, server, storage});
    scope.set(todoToken, new TodoCarburetor(api));
    scope.set(detailsToken, createDetailsCache(api));

    const todos = scope.get(todoToken);
    const status = scope.get(statusToken);
    const filter = scope.get(filterToken);
    const settings = scope.get(settingsToken);
    const notices = scope.get(noticesToken);
    const details = scope.get(detailsToken);
    const notes = scope.get(notesToken);
    const views = new TodoViews(todos, filter);
    const undo = new UndoCarburetor(todos);

    scope.set(viewsToken, views);
    scope.set(undoToken, undo);

    const reportStorage = (error: unknown): void => {
        notices.push('Storage: ' + describeFailure(error));
    };

    // Loads what was stored, then mirrors every change back.
    const stopFilter = storage ? persist(filter, {key: 'todo-demo:filter', storage, onError: reportStorage}) : idle;
    const stopSettings = storage
        ? persist(settings, {
            key: 'todo-demo:settings',
            storage,
            version: 2,
            migrate: SETTINGS_MIGRATIONS,
            prune: true,
            previousKeys: ['todo-demo:theme'],
            onCorrupt: 'reset',
            throttleMs: 200,
            onError: reportStorage,
        })
        : idle;

    // Outside React, a store is observed with subscribe(); no reads means every write.
    const statusSubscriptionId = todos.subscribe(() => {
        status.setEmittedMessage((new Date()).toISOString());
    });

    // A one-off event: what was deleted is no longer worth keeping in the caches.
    const stopForgetting = todos.on('removed', ({ids}) => {
        ids.forEach((id: string) => {
            details.forget(id);
            notes.forget(id);
        });
    });

    // storeEffect over a computed: runs when its value changes, over any number of stores.
    const stopCelebrating = storeEffect(views.progress, (progress: number) => {
        if (progress === 100) {
            notices.push('Everything is done');
        }
    });

    return {
        scope,
        flush: () => {
            stopFilter.flush();
            stopSettings.flush();
        },
        dispose: () => {
            todos.unsubscribe(statusSubscriptionId);
            stopForgetting();
            stopCelebrating();
            stopFilter();
            stopSettings();
            undo.disconnect();
        },
    };
};
