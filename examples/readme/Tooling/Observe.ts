import {Carburetor, connectDevTools, diagnostics} from '@react-carburetor/core';
import type {IUpdateTrace} from '@react-carburetor/core';

interface ITodos {activeCount: number}

export const todos = new Carburetor<ITodos>({activeCount: 0});

const selectActive = (data: ITodos): number => data.activeCount;

const showInTitle = (count: number): void => {
    document.title = `${count} open`;
};

const logFailure = (error: unknown, source: string): void => {
    console.error(source, error);
};

const logTrace = ({subscriber, store, paths}: IUpdateTrace): void => {
    console.debug(subscriber, store, paths);
};

// #region observe
// Follows one selection outside React; runs only when it changed.
const stopTitle = todos.watch(selectActive, showInTitle);

// Redux DevTools: state inspection and time travel.
const stopDevTools = connectDevTools({todos});

// Whatever a subscriber, a listener or a cleanup throws is isolated and reported here.
diagnostics.setFailureHandler(logFailure);

// Development builds: which subscriber woke, and which written paths it had read.
const stopTrace = diagnostics.traceUpdates(logTrace);
// #endregion observe

export const stopObserving = (): void => {
    stopTitle();
    stopDevTools();
    stopTrace();
    diagnostics.setFailureHandler(undefined);
};
