import * as React from "react";
import {bind, ScopedAntiHookComponent} from "../../../Carburetor/index";
import {environmentToken} from "../../Scope/Tokens/Features/environmentToken";
import {PanelCard} from "../Shell/PanelCard";

/** The controls of the fake server: how slow it is, and whether the next request fails. */
export class ServerPanel extends ScopedAntiHookComponent {
    /** The server store of this scope. */
    private readonly server = this.connect(() => this.resolve(environmentToken).server);

    /** Changes the latency of the requests started from now on. */
    @bind
    public handleLatency(event: React.ChangeEvent<HTMLSelectElement>): void {
        this.resolve(environmentToken).server.setLatency(Number(event.target.value));
    }

    /** Arms or disarms the failure of the next answer. */
    @bind
    public handleFailNext(event: React.ChangeEvent<HTMLInputElement>): void {
        this.resolve(environmentToken).server.setFailNext(event.target.checked);
    }

    /** Reads the controls and the two counters. */
    public render() {
        const {latency, failNext, answered, aborted} = this.server;

        return (
            <PanelCard title="Fake server" testId="server-panel">
                <div className="flex flex-wrap items-center gap-3">
                    <label>
                        latency{' '}
                        <select value={latency} onChange={this.handleLatency} data-testid="server-latency">
                            <option value={0}>0 ms</option>
                            <option value={400}>400 ms</option>
                            <option value={2000}>2 s</option>
                        </select>
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={failNext}
                            onChange={this.handleFailNext}
                            data-testid="server-fail-next"
                        />{' '}
                        fail the next request
                    </label>
                    <span className="ml-auto font-mono text-[11px] text-slate-400" data-testid="server-counts">
                        answered {answered} · cancelled {aborted}
                    </span>
                </div>
            </PanelCard>
        );
    }
}
