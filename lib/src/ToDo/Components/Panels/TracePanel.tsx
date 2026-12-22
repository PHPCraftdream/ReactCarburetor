import * as React from "react";
import {bind, diagnostics, ScopedAntiHookComponent, TDisposer} from "../../../Carburetor/index";
import {traceToken} from "../../Scope/Tokens/Features/traceToken";
import {PanelCard} from "../Shell/PanelCard";

interface ITracePanelState {
    enabled: boolean;
}

/**
 * One recorded wake-up.
 *
 * @param entry - who woke and why
 * @param index - its place; entries may repeat
 */
const renderEntry = (entry: string, index: number) => <li key={index}>{entry}</li>;

/** Shows which subscribers the latest writes woke: precision made visible. Development only. */
export class TracePanel extends ScopedAntiHookComponent<object, ITracePanelState> {
    /** Tracing is off until asked for. */
    public state: ITracePanelState = {enabled: false};

    /** The recorded wake-ups of this scope. */
    private readonly trace = this.connect(() => this.resolve(traceToken));

    /** Listens while the box is ticked. */
    protected useEffects(): void {
        this.useEffect('trace', this.startTracing, [this.state.enabled]);
    }

    /** Starts listening; the returned disposer ends it. */
    @bind
    protected startTracing(): TDisposer | undefined {
        if (!this.state.enabled) {
            return undefined;
        }

        return diagnostics.traceUpdates(this.resolve(traceToken).record);
    }

    /** Ticks or unticks the box. */
    @bind
    public handleToggle(event: React.ChangeEvent<HTMLInputElement>): void {
        this.setState({enabled: event.target.checked});
    }

    /** Reads the recorded entries. */
    public render() {
        const {entries} = this.trace;

        return (
            <PanelCard title="Who woke up" testId="trace-panel">
                <label>
                    <input
                        type="checkbox"
                        checked={this.state.enabled}
                        onChange={this.handleToggle}
                        data-testid="trace-enabled"
                    />{' '}
                    trace updates (development builds)
                </label>
                <ul className="font-mono text-[11px]" data-testid="trace-entries">{entries.map(renderEntry)}</ul>
            </PanelCard>
        );
    }
}
