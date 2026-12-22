import {createResourceReader} from '@/Interop/createResourceReader';
import {EResourceStatus} from '@/Carburetor/Models/Enums/EResourceStatus';
import type {IResourceResolution, IResourceSource, IResourceView} from '@/Carburetor/Models/Resource';

/** A source whose own code can release the reader from inside any of its calls. */
class Source implements IResourceSource<{value: number}, []> {
    public subscriptions = new Map<string, () => void>();
    public nextId = 0;
    public version = 0;

    public resolve(): IResourceResolution<{value: number}> {
        const view: IResourceView<{value: number}> = {
            status: EResourceStatus.Idle, isIdle: true, isPending: false, isSuccess: false, isError: false,
            data: undefined, error: undefined, updatedAt: undefined, refreshing: false,
            invalidated: false, failed: false, stale: true,
        };

        return {key: 'x', path: 'entry', present: false, view, fieldView: (_resolution, record) => {
            record('entry.status');

            return view;
        }};
    }
    public getVersion(): number { return this.version; }
    public subscribe(callback: () => void): string {
        const id = `subscription-${++this.nextId}`;
        this.subscriptions.set(id, callback);

        return id;
    }
    public unsubscribe(id: string): void { this.subscriptions.delete(id); }
    public load(): Promise<void> { return Promise.resolve(); }
}

/** A committed, subscribed reader of the source. */
const attach = (source: Source) => {
    const reader = createResourceReader(source, 'entry');
    reader.commit(reader.evaluate([], source.resolve(), view => view.status));

    return {reader, stop: reader.subscribe(() => {})};
};

/** Releases the reader from inside the next `resolve`, once. */
const releaseInResolve = (source: Source, stop: () => void): void => {
    const resolve = source.resolve.bind(source);
    source.resolve = () => {
        source.resolve = resolve;
        stop();

        return resolve();
    };
};

describe('createResourceReader released by the source\'s own code', () => {
    test('during a refresh: nothing is left to attach again', () => {
        const source = new Source();
        const {reader, stop} = attach(source);
        const [change] = source.subscriptions.values();

        releaseInResolve(source, stop);
        source.version++;
        change();

        expect(source.subscriptions.size).toBe(0);
        reader.subscribe(() => {});
        expect(source.subscriptions.size).toBe(0);
    });

    test('during a commit: the candidate is not published', () => {
        const source = new Source();
        const {reader, stop} = attach(source);
        const next = reader.evaluate([], source.resolve(), view => view.stale);

        releaseInResolve(source, stop);
        reader.commit(next);

        expect(source.subscriptions.size).toBe(0);
        reader.subscribe(() => {});
        expect(source.subscriptions.size).toBe(0);
    });

    test('during the subscribe of a new attachment: no registration stays', () => {
        const source = new Source();
        const {reader, stop} = attach(source);
        const subscribe = source.subscribe.bind(source);
        source.subscribe = (callback: () => void) => {
            const id = subscribe(callback);
            stop();

            return id;
        };

        reader.commit(reader.evaluate([], source.resolve(), view => view.stale));

        expect(source.subscriptions.size).toBe(0);
    });
});
