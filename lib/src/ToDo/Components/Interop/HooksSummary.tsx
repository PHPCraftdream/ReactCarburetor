import * as React from "react";
import {
    useCarburetorEvent,
    useCarburetorValue,
    useComputedValue,
    useResourceValue,
} from "@react-carburetor/core/interop";
import {Computed, IResourceView, ResourceCache, TReadonly} from "../../../Carburetor/index";
import {ITodoDetails, ITodoList} from "../../API/Models";
import {TodoCarburetor} from "../../Carburetors/TodoCarburetor";

interface IEstimateProps {
    id: string;
    details: ResourceCache<ITodoDetails, [id: string]>;
}

interface IHooksSummaryProps {
    todos: TodoCarburetor;
    progress: Computed<number>;
    details: ResourceCache<ITodoDetails, [id: string]>;
    added: number;
    onCreated: () => void;
}

const selectFirstId = (data: TReadonly<ITodoList>): string | undefined => data.orderIds[0];

const selectEstimate = (view: TReadonly<IResourceView<ITodoDetails>>): number | undefined => view.data?.estimateMinutes;

/** A cached resource read through a hook: loaded after commit, shared with the class readers. */
function FirstEstimate({id, details}: IEstimateProps): React.ReactElement {
    const minutes = useResourceValue(details, [id], selectEstimate);

    return <span data-testid="hooks-estimate">{minutes === undefined ? '…' : minutes + ' min'}</span>;
}

/** The same stores read by function components, as a hooks-based codebase would. */
export function HooksSummary({todos, progress, details, added, onCreated}: IHooksSummaryProps): React.ReactElement {
    const firstId = useCarburetorValue(todos, selectFirstId);
    const done = useComputedValue(progress);

    useCarburetorEvent(todos, 'created', onCreated);

    return (
        <div className="flex flex-wrap items-center gap-3">
            <span data-testid="hooks-progress">{done}% done</span>
            <span data-testid="hooks-added">added here: {added}</span>
            <span>
                first todo: {firstId === undefined ? '—' : <FirstEstimate id={firstId} details={details}/>}
            </span>
        </div>
    );
}
