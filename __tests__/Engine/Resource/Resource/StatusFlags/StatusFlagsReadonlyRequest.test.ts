import {EResourceStatus, IResourceData, ResourceCarburetor} from '@/Carburetor';

describe('ResourceCarburetor status flags capability on request start (F3)', () => {
    test('load succeeds when isIdle is a readonly non-configurable flag', async () => {
        const resource = new ResourceCarburetor<string, [string]>(async key => `answer-${key}`);

        // Seed an idle slot whose isIdle flag is frozen: readonly and non-configurable,
        // while every other field stays writable.
        const seeded = {
            ...resource.getData(),
            data: 'seed' as string | undefined,
            updatedAt: 1 as number | undefined,
        };
        Object.defineProperty(seeded, 'isIdle', {
            value: true, writable: false, configurable: false, enumerable: true,
        });
        resource.setData(seeded as IResourceData<string>);

        // The request start capability check ignores the status flags; whatever happens
        // next must not throw on the readonly flag write nor strand the readonly flag.
        await expect(resource.load('a')).resolves.toBeUndefined();

        const data = resource.getData();
        expect(data.status).toBe(EResourceStatus.Success);
        expect(data.isSuccess).toBe(true);
        expect(data.isIdle).toBe(false);
        expect(data.data).toBe('answer-a');
    });
});

const freezeSnapshot = <T>(state: IResourceData<T>): IResourceData<T> => {
    const snapshot = {...state};
    for (const field of ['status', 'data', 'error', 'updatedAt', 'isIdle', 'isPending', 'isSuccess', 'isError']) {
        Object.defineProperty(snapshot, field, {
            value: snapshot[field as keyof IResourceData<T>],
            writable: false, enumerable: true, configurable: true,
        });
    }
    return snapshot;
};

describe('settlement handles a readonly public replacement', () => {
    test('a keyless frozen setData does not strand an in-flight success', async () => {
        let resolveLoader: (value: string) => void = () => undefined;
        const resource = new ResourceCarburetor<string, []>(
            () => new Promise<string>(resolve => { resolveLoader = resolve; })
        );
        const pending = resource.load();
        const snapshot = freezeSnapshot(resource.getData());
        resource.setData(snapshot);
        resolveLoader('late');
        await expect(pending).resolves.toBeUndefined();
        expect(resource.getData().status).toBe(EResourceStatus.Success);
        expect(resource.getData().data).toBe('late');
    });

    test('a keyless frozen setData does not break abort', async () => {
        let resolveLoader: (value: string) => void = () => undefined;
        const resource = new ResourceCarburetor<string, []>(
            () => new Promise<string>(resolve => { resolveLoader = resolve; })
        );
        const pending = resource.load();
        resource.setData(freezeSnapshot(resource.getData()));
        expect(() => resource.abort()).not.toThrow();
        resolveLoader('late');
        await expect(pending).resolves.toBeUndefined();
        expect(resource.getData().status).toBe(EResourceStatus.Idle);
    });

    test('a keyless frozen setData does not strand an in-flight error', async () => {
        let rejectLoader: (error: unknown) => void = () => undefined;
        const resource = new ResourceCarburetor<string, []>(
            () => new Promise<string>((_, reject) => { rejectLoader = reject; })
        );
        const pending = resource.load();
        resource.setData(freezeSnapshot(resource.getData()));
        rejectLoader(new Error('boom'));
        await expect(pending).resolves.toBeUndefined();
        expect(resource.getData().status).toBe(EResourceStatus.Error);
        expect(resource.getData().error).toBe('boom');
    });
});

/** A resource whose next install of a state fails after the state is in place. */
class RefusingResource extends ResourceCarburetor<string, []> {
    public refuses: boolean = false;

    protected didSetData(): void {
        super.didSetData();

        if (!this.refuses) return;
        this.refuses = false;
        throw new Error('publication refused');
    }
}

describe('a refused restart over a readonly pending state', () => {
    test('leaves the slot idle and loadable again', async () => {
        let calls = 0;
        const resource = new RefusingResource(() => {
            calls++;

            return new Promise<string>(() => undefined);
        });
        const first = resource.load();

        resource.setData(freezeSnapshot(resource.getData()));
        resource.refuses = true;

        await expect(resource.refresh()).rejects.toThrow('publication refused');
        await expect(first).rejects.toThrow('publication refused');
        expect(resource.getData()).toMatchObject({status: EResourceStatus.Idle, isIdle: true, isPending: false});

        void resource.load();
        expect(calls).toBe(2);
        expect(resource.getData().status).toBe(EResourceStatus.Pending);
    });
});

describe.each(['preventExtensions', 'seal'] as const)('a state read back from JSON and closed with %s', close => {
    /** A resource whose state is reinstalled as a server payload would be. */
    const makeResource = () => {
        const calls: Array<{resolve: (value: string) => void; reject: (error: unknown) => void}> = [];
        const resource = new ResourceCarburetor<string, []>(
            () => new Promise<string>((resolve, reject) => { calls.push({resolve, reject}); })
        );
        const reload = (): void => {
            const state = JSON.parse(JSON.stringify(resource.getData())) as IResourceData<string>;

            resource.setData(Object[close](state));
        };

        return {resource, calls, reload};
    };

    test('takes the answer of a request running over it', async () => {
        const {resource, calls, reload} = makeResource();
        const request = resource.load();

        reload();
        calls[0].resolve('answer');
        await request;

        expect(resource.getData()).toMatchObject({status: EResourceStatus.Success, data: 'answer'});
        expect(resource.getData().updatedAt).toEqual(expect.any(Number));
    });

    test('takes a failure', async () => {
        const {resource, calls, reload} = makeResource();
        const request = resource.load();

        reload();
        calls[0].reject(new Error('offline'));
        await request;

        expect(resource.getData()).toMatchObject({status: EResourceStatus.Error, error: 'offline'});
    });

    test('restarts and publishes', async () => {
        const {resource, calls, reload} = makeResource();

        reload();
        const request = resource.load();
        calls[0].resolve('answer');
        await request;

        expect(resource.getData()).toMatchObject({status: EResourceStatus.Success, data: 'answer'});
    });
});
