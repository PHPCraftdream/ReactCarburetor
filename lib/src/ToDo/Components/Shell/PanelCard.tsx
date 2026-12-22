import * as React from "react";

interface IPanelCardProps {
    title: string;
    testId: string;
    children?: React.ReactNode;
}

/** The frame of one side panel: a function, since it only displays its props. */
export function PanelCard({title, testId, children}: IPanelCardProps): React.ReactElement {
    return (
        <section
            className="rounded-2xl border border-slate-200/70 bg-white/85 px-5 py-3 text-sm text-slate-600 shadow-sm dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300"
            data-testid={testId}
        >
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</h2>
            {children}
        </section>
    );
}
