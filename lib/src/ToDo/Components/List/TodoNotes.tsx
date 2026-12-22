import * as React from "react";
import {ScopedAntiHookComponent} from "../../../Carburetor/index";
import {notesToken} from "../../Scope/Tokens/Features/notesToken";

interface ITodoNotesProps {
    id: string;
}

/**
 * One line of the notes.
 *
 * @param line - its text
 * @param index - its place; lines may repeat
 */
const renderLine = (line: string, index: number) => <li key={index}>{line}</li>;

/** Read through Suspense: it suspends while loading and throws a failure to the boundary. */
export class TodoNotes extends ScopedAntiHookComponent<ITodoNotesProps> {
    /** Draws the notes; there is no loading branch, the boundary above has it. */
    public render() {
        const notes = this.suspendResource(this.resolve(notesToken), this.props.id);

        return <ul className="list-disc pl-5" data-testid="todo-notes">{notes.lines.map(renderLine)}</ul>;
    }
}
