import * as React from "react";
import {bind, ScopedAntiHookComponent} from "../../../Carburetor/index";
import {detailsToken} from "../../Scope/Tokens/detailsToken";
import {todoToken} from "../../Scope/Tokens/todoToken";
import {viewsToken} from "../../Scope/Tokens/viewsToken";
import {PanelCard} from "../Shell/PanelCard";
import {HooksSummary} from "./HooksSummary";

interface IHooksPanelState {
    added: number;
}

const countOne = (state: IHooksPanelState): IHooksPanelState => ({added: state.added + 1});

/** The boundary: a class resolves the scope and hands the stores to function components. */
export class HooksPanel extends ScopedAntiHookComponent<object, IHooksPanelState> {
    /** Todos created while the panel is mounted. */
    public state: IHooksPanelState = {added: 0};

    /** Counts one creation. */
    @bind
    public handleCreated(): void {
        this.setState(countOne);
    }

    /** Passes stable references only. */
    public render() {
        return (
            <PanelCard title="Hooks interop" testId="hooks-panel">
                <HooksSummary
                    todos={this.resolve(todoToken)}
                    progress={this.resolve(viewsToken).progress}
                    details={this.resolve(detailsToken)}
                    added={this.state.added}
                    onCreated={this.handleCreated}
                />
            </PanelCard>
        );
    }
}
