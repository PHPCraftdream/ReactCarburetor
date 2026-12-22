import * as React from "react";
import {bind} from "../../../Carburetor/index";
import {describeFailure} from "../../../Carburetor/Store/Diagnostics/Failures/describeFailure";

interface INotesBoundaryProps {
    onRetry: () => void;
    children?: React.ReactNode;
}

interface INotesBoundaryState {
    message: string | undefined;
}

/** Catches what a suspended read throws and offers another attempt. */
export class NotesBoundary extends React.Component<INotesBoundaryProps, INotesBoundaryState> {
    /** The failure's words; React calls this for an error thrown below. */
    public static getDerivedStateFromError(error: unknown): INotesBoundaryState {
        return {message: describeFailure(error)};
    }

    /** Nothing has failed yet. */
    public state: INotesBoundaryState = {message: undefined};

    /** Re-arms the failed entry, then renders the children again. */
    @bind
    public handleRetry(): void {
        this.props.onRetry();
        this.setState({message: undefined});
    }

    /** The children, or the failure with a retry. */
    public render() {
        const {message} = this.state;

        if (message === undefined) {
            return this.props.children;
        }

        return (
            <p role="alert" data-testid="notes-error">
                Notes failed: {message}{' '}
                <button type="button" onClick={this.handleRetry} data-testid="notes-retry">
                    retry
                </button>
            </p>
        );
    }
}
