import {carburetorToken} from "../../../../Carburetor/index";
import {ITodoEnvironment} from "../../Models";

/** The server, the API over it and the storage of one scope; createTodoScope seeds it. */
export const environmentToken = carburetorToken<ITodoEnvironment>(() => {
    throw new Error('environmentToken is seeded by createTodoScope: it needs that scope\'s own API.');
}, 'environment');
