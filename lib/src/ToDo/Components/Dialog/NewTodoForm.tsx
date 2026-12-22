import * as React from "react";
import {bind, ScopedAntiHookComponent} from "../../../Carburetor/index";
import {describeFailure} from "../../../Carburetor/Store/Diagnostics/Failures/describeFailure";
import {draftToken} from "../../Scope/Tokens/Features/draftToken";
import {environmentToken} from "../../Scope/Tokens/Features/environmentToken";
import {noticesToken} from "../../Scope/Tokens/Features/noticesToken";
import {notesToken} from "../../Scope/Tokens/Features/notesToken";
import {todoToken} from "../../Scope/Tokens/todoToken";

interface INewTodoFormProps {
    onClose: () => void;
}

const FIELD = 'w-full rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700';

/** The draft's fields; the draft store comes from the child scope, the rest from its parent. */
export class NewTodoForm extends ScopedAntiHookComponent<INewTodoFormProps> {
    /** The draft of this form's scope. */
    private readonly draft = this.connect(() => this.resolve(draftToken));

    /** Writes the title being typed. */
    @bind
    public handleTitle(event: React.ChangeEvent<HTMLInputElement>): void {
        this.resolve(draftToken).setTitle(event.target.value);
    }

    /** Writes the notes being typed. */
    @bind
    public handleNotes(event: React.ChangeEvent<HTMLTextAreaElement>): void {
        this.resolve(draftToken).setNotes(event.target.value);
    }

    /** Creates the todo, sends its notes and closes the form. */
    @bind
    public handleSubmit(event: React.FormEvent): void {
        event.preventDefault();

        const draft = this.resolve(draftToken);
        const {title, notes} = draft.getData();

        if (title.trim() === '') {
            return;
        }

        const id = this.resolve(todoToken).addTodo(title.trim());

        if (notes.trim() !== '') {
            void this.saveNotes(id, notes.trim().split('\n'));
        }

        draft.reset();
        this.props.onClose();
    }

    /**
     * Saves the notes and installs the server's answer, so reading them costs no request.
     *
     * @param id - the new todo
     * @param lines - the notes, one line each
     */
    protected async saveNotes(id: string, lines: string[]): Promise<void> {
        const {api} = this.resolve(environmentToken);
        const cache = this.resolve(notesToken);
        const notices = this.resolve(noticesToken);

        try {
            cache.setAnswer([id], await api.saveNotes(id, lines));
        } catch (error) {
            notices.push('Notes not saved: ' + describeFailure(error));
        }
    }

    /** Reads both fields; the submit button follows the title. */
    public render() {
        const {title, notes} = this.draft;

        return (
            <form className="flex flex-col gap-2" onSubmit={this.handleSubmit} data-testid="dialog-form">
                <input value={title} onChange={this.handleTitle} placeholder="title" className={FIELD} data-testid="draft-title"/>
                <textarea
                    value={notes}
                    onChange={this.handleNotes}
                    placeholder="notes, one per line"
                    className={FIELD}
                    data-testid="draft-notes"
                />
                <div className="flex gap-3">
                    <button type="submit" disabled={title.trim() === ''} data-testid="draft-save">
                        add
                    </button>
                    <button type="button" onClick={this.props.onClose} data-testid="draft-cancel">
                        close, keep the text
                    </button>
                </div>
            </form>
        );
    }
}
