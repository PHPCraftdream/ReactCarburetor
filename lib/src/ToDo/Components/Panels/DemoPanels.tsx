import * as React from "react";
import {NewTodoDialog} from "../Dialog/NewTodoDialog";
import {HooksPanel} from "../Interop/HooksPanel";
import {CachePanel} from "./CachePanel";
import {SearchPanel} from "./SearchPanel";
import {ServerPanel} from "./ServerPanel";
import {SettingsPanel} from "./SettingsPanel";
import {Toasts} from "./Toasts";
import {TracePanel} from "./TracePanel";

/** Every side panel, in the order they read best. */
export function DemoPanels(): React.ReactElement {
    return (
        <>
            <Toasts/>
            <NewTodoDialog/>
            <SearchPanel/>
            <ServerPanel/>
            <CachePanel/>
            <SettingsPanel/>
            <HooksPanel/>
            <TracePanel/>
        </>
    );
}
