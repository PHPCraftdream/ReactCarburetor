/**
 * Counts a component's committed renders for the demo's badges. `render()` itself runs twice under
 * StrictMode, so counting calls there would show two re-renders for one.
 */
export class CommitCounter {
    /** Whether the first commit happened. */
    private mounted: boolean = false;

    /** Committed updates since then. */
    private updates: number = 0;

    /** The number of the render being drawn: 1 on mount, one more per committed update. */
    public current(): number {
        return this.mounted ? this.updates + 2 : 1;
    }

    /** Call from componentDidMount. */
    public didMount(): void {
        this.mounted = true;
    }

    /** Call from componentDidUpdate. */
    public didUpdate(): void {
        this.updates++;
    }
}
