import * as React from "react";
import {AntiHookComponent, bind, CarburetorChildScope} from "../../../Carburetor/index";
import {draftToken} from "../../Scope/Tokens/Features/draftToken";
import {PanelCard} from "../Shell/PanelCard";
import {NewTodoForm} from "./NewTodoForm";

interface INewTodoDialogState {
    open: boolean;
}

/** The tokens the dialog's own scope creates and disposes; stable for the boundary's life. */
const DRAFT_TOKENS = [draftToken];

/** A form with a store of its own that lives exactly as long as the form is open. */
export class NewTodoDialog extends AntiHookComponent<object, INewTodoDialogState> {
    /** Closed until asked for. */
    public state: INewTodoDialogState = {open: false};

    /** Opens the form. */
    @bind
    public handleOpen(): void {
        this.setState({open: true});
    }

    /** Closes the form, which disposes its scope. */
    @bind
    public handleClose(): void {
        this.setState({open: false});
    }

    /** The button, or the form inside a child scope. */
    public render() {
        return (
            <PanelCard title="New todo with notes" testId="dialog-panel">
                {this.state.open
                    ? (
                        <CarburetorChildScope tokens={DRAFT_TOKENS}>
                            <NewTodoForm onClose={this.handleClose}/>
                        </CarburetorChildScope>
                    )
                    : (
                        <button type="button" onClick={this.handleOpen} data-testid="dialog-open">
                            open the form
                        </button>
                    )}
            </PanelCard>
        );
    }
}
