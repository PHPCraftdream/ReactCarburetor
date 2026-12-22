import {IServerControls, ITodoDetails, ITodoList, ITodoNotes, IToDoServerAPI} from "./Models";

let todoList: ITodoList = {
    items: {
        workTodo1: {
            id: 'workTodo1',
            done: false,
            title: 'do work #1',
        },
        workTodo5: {
            id: 'workTodo5',
            done: false,
            title: 'do lunch',
        },
        workTodo8: {
            id: 'workTodo8',
            done: false,
            title: 'do work #2',
        },
        workTodo9: {
            id: 'workTodo9',
            done: false,
            title: 'go home',
        }
    },
    orderIds: ['workTodo1', 'workTodo5', 'workTodo8', 'workTodo9']
};

/** A copy, so the fake server and the client never share a mutable object. */
const cloneDataObject = <T>(data: T): T => JSON.parse(JSON.stringify(data));

/** A stable pseudo-estimate, so the same id always gets the same answer. */
const estimateOf = (id: string): number => {
    let hash = 0;

    for (let index = 0; index < id.length; index++) {
        hash = (hash * 31 + id.charCodeAt(index)) % 997;
    }

    return 5 + hash % 55;
};

const readTodoList = (): ITodoList => cloneDataObject(todoList);

const titleOf = (id: string): string => todoList.items[id].title;

export class MockToDoClientAPI implements IToDoServerAPI {
    /** Notes saved during this session, by todo id. */
    private readonly notes = new Map<string, string[]>();

    /** Minutes added to the estimate of a todo during this session. */
    private readonly added = new Map<string, number>();

    /**
     * Takes how slow the fake network is.
     *
     * @param latency - milliseconds each answer takes; 0 answers on the next microtask
     * @param server - the control panel; it decides the latency and the failures, and counts
     */
    constructor(protected latency: number = 0, protected server?: IServerControls) {
    }

    /** Returns the stored list, as a network client would. */
    public getTodoList = (signal?: AbortSignal): Promise<ITodoList> => {
        return this.respond(readTodoList, signal);
    };

    /** Stores the list and echoes back what was saved. */
    public updateTodoList = (data: ITodoList): Promise<ITodoList> => {
        todoList = cloneDataObject(data);

        return this.respond(readTodoList);
    };

    /**
     * Answers the server-side details of one todo, fresh on every call.
     *
     * @param id - the todo asked about
     * @param signal - cancels the answer while it is on its way
     */
    public getTodoDetails = (id: string, signal?: AbortSignal): Promise<ITodoDetails> => {
        return this.respond(() => this.detailsOf(id), signal);
    };

    /**
     * Answers the notes of one todo.
     *
     * @param id - the todo asked about
     * @param signal - cancels the answer while it is on its way
     */
    public getTodoNotes = (id: string, signal?: AbortSignal): Promise<ITodoNotes> => {
        return this.respond(() => this.notesOf(id), signal);
    };

    /**
     * Stores the notes of one todo and answers what was stored.
     *
     * @param id - the todo the notes belong to
     * @param lines - the notes, one line each
     */
    public saveNotes = (id: string, lines: string[]): Promise<ITodoNotes> => {
        return this.respond(() => {
            this.notes.set(id, lines.slice());

            return this.notesOf(id);
        });
    };

    /**
     * Raises the estimate of one todo and answers the new number alone.
     *
     * @param id - the todo asked about
     * @param minutes - how much to add
     */
    public addMinutes = (id: string, minutes: number): Promise<number> => {
        return this.respond(() => {
            this.added.set(id, (this.added.get(id) ?? 0) + minutes);

            return this.detailsOf(id).estimateMinutes;
        });
    };

    /**
     * Drops what was added to an estimate and answers the whole record.
     *
     * @param id - the todo asked about
     */
    public recalculate = (id: string): Promise<ITodoDetails> => {
        return this.respond(() => {
            this.added.delete(id);

            return this.detailsOf(id);
        });
    };

    /**
     * Answers the titles of the stored list that contain the query.
     *
     * @param query - what to look for, case-insensitively
     * @param signal - cancels the answer while it is on its way
     */
    public searchTitles = (query: string, signal?: AbortSignal): Promise<string[]> => {
        const needle = query.trim().toLowerCase();

        return this.respond(() => {
            const titles = todoList.orderIds.map(titleOf);

            return titles.filter((title: string) => title.toLowerCase().includes(needle));
        }, signal);
    };

    /**
     * The details record of one todo as the server holds it now.
     *
     * @param id - the todo asked about
     */
    protected detailsOf = (id: string): ITodoDetails => ({
        id,
        estimateMinutes: estimateOf(id) + (this.added.get(id) ?? 0),
        checkedAt: new Date().toISOString(),
    });

    /**
     * The notes of one todo, or a starting line when nothing was saved.
     *
     * @param id - the todo asked about
     */
    protected notesOf = (id: string): ITodoNotes => ({
        id,
        lines: this.notes.get(id)?.slice() ?? ['No notes yet'],
    });

    /**
     * Resolves after the latency, rejects with an AbortError once the signal fires, and refuses
     * when the control panel asked the next answer to fail.
     *
     * @param answer - builds the value when the latency is over
     * @param signal - cancels the answer while it is on its way
     */
    protected respond = <T>(answer: () => T, signal?: AbortSignal): Promise<T> => {
        const latency = this.server ? this.server.latency() : this.latency;

        if (latency === 0 && !this.server) {
            return Promise.resolve(answer());
        }

        return new Promise<T>((resolve, reject) => {
            const settle = (): void => {
                if (this.server?.takeFailure()) {
                    reject(new Error('the server refused the request'));
                } else {
                    this.server?.countAnswer();
                    resolve(answer());
                }
            };
            const timer = setTimeout(settle, latency);

            signal?.addEventListener('abort', () => {
                clearTimeout(timer);
                this.server?.countAbort();
                reject(new DOMException('The request was aborted.', 'AbortError'));
            }, {once: true});
        });
    };
}
