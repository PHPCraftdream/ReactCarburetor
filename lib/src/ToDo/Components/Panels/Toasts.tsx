import * as React from "react";
import {bind, ScopedAntiHookComponent} from "../../../Carburetor/index";
import {ITodoEvents} from "../../Carburetors/Models";
import {noticesToken} from "../../Scope/Tokens/Features/noticesToken";
import {todoToken} from "../../Scope/Tokens/todoToken";

/** The list's one-off events turned into expiring messages. */
export class Toasts extends ScopedAntiHookComponent {
    /** The messages of this scope. */
    private readonly notices = this.connect(() => this.resolve(noticesToken));

    /** Listens for as long as the component is mounted. */
    protected useEffects(): void {
        const todos = this.resolve(todoToken);

        this.useEvent(todos, 'created', this.announceCreated);
        this.useEvent(todos, 'removed', this.announceRemoved);
        this.useEvent(todos, 'completed', this.announceCompleted);
    }

    /** Says what was added. */
    @bind
    protected announceCreated({title}: ITodoEvents['created']): void {
        this.resolve(noticesToken).push(title ? 'Added “' + title + '”' : 'Added a todo');
    }

    /** Says what was removed. */
    @bind
    protected announceRemoved({ids, title}: ITodoEvents['removed']): void {
        const unnamed = ids.length === 1 ? 'Removed a todo' : 'Removed ' + ids.length + ' todos';

        this.resolve(noticesToken).push(title ? 'Removed “' + title + '”' : unnamed);
    }

    /** Says how many were completed at once. */
    @bind
    protected announceCompleted({count}: ITodoEvents['completed']): void {
        this.resolve(noticesToken).push('Completed ' + count + ' todos');
    }

    /** Closes one message; the button's value names it. */
    @bind
    public handleDismiss(event: React.MouseEvent<HTMLButtonElement>): void {
        this.resolve(noticesToken).dismiss(event.currentTarget.value);
    }

    /** One message with its close button. */
    @bind
    protected renderNotice(id: string) {
        return (
            <li key={id} className="flex items-center gap-2" data-testid="toast">
                <span className="flex-1">{this.notices.items[id].text}</span>
                <button type="button" value={id} onClick={this.handleDismiss} data-testid="toast-dismiss">
                    ×
                </button>
            </li>
        );
    }

    /** Draws nothing while there is nothing to say. */
    public render() {
        const {order} = this.notices;

        if (order.length === 0) {
            return null;
        }

        return (
            <ul
                className="rounded-2xl bg-slate-900 px-5 py-2 text-sm text-white dark:bg-slate-100 dark:text-slate-900"
                role="status"
                data-testid="toasts"
            >
                {order.map(this.renderNotice)}
            </ul>
        );
    }
}
