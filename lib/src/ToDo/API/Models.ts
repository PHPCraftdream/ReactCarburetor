import {IDict} from "../../Carburetor/index";

export interface ITodo {
    id: string;
    title: string;
    done: boolean;
}

export interface ITodoList {
    items: IDict<ITodo>;
    orderIds: string[];
    doneCount?: number;
    activeCount?: number;
}

/** What the server knows about one todo beyond the list itself. */
export interface ITodoDetails {
    id: string;
    estimateMinutes: number;
    checkedAt: string;
}

/** Free-form lines kept on the server for one todo. */
export interface ITodoNotes {
    id: string;
    lines: string[];
}

export interface IToDoClientAPI {
    getTodoList: (signal?: AbortSignal) => Promise<ITodoList>;
    updateTodoList: (data: ITodoList) => Promise<ITodoList>;
    getTodoDetails: (id: string, signal?: AbortSignal) => Promise<ITodoDetails>;
}

/** Everything the demo asks its server for: the list itself and the per-todo extras. */
export interface IToDoServerAPI extends IToDoClientAPI {
    getTodoNotes: (id: string, signal?: AbortSignal) => Promise<ITodoNotes>;
    saveNotes: (id: string, lines: string[]) => Promise<ITodoNotes>;
    addMinutes: (id: string, minutes: number) => Promise<number>;
    recalculate: (id: string) => Promise<ITodoDetails>;
    searchTitles: (query: string, signal?: AbortSignal) => Promise<string[]>;
}

/** What the fake server's control panel decides about the next answers. */
export interface IServerControls {
    latency: () => number;
    takeFailure: () => boolean;
    countAnswer: () => void;
    countAbort: () => void;
}
