import * as React from "react";
import {TodoApp} from "../../TodoApp";
import {DemoPanels} from "../Panels/DemoPanels";

/** The page: the todo card and the panels that show what else the library does. */
export function TodoShell(): React.ReactElement {
    return (
        <div className="min-h-full bg-linear-to-b from-slate-50 via-slate-100 to-slate-200 px-4 py-10 sm:py-16 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
            <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
                <TodoApp/>
                <DemoPanels/>
            </div>
        </div>
    );
}
