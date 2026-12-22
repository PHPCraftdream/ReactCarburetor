import {EResourceStatus} from '@/Carburetor/Models/Enums/EResourceStatus';
import {ResourceCarburetor} from '@/Carburetor/Resource/ResourceCarburetor';
import {TestCache} from '../Helpers/TestCache';

/** A cache whose next install of a state fails after the state is in place. */
class RefusingCache extends TestCache<string, string> {
    public refuses: boolean = false;

    protected didSetData(): void {
        super.didSetData();

        if (!this.refuses) return;
        this.refuses = false;
        throw new Error('publication refused');
    }
}

const nextTask = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('a clear() by a subscriber of an answer settled into a locked state', () => {
    test('the cleared answer is not served from memory again', async () => {
        const pending: Array<(value: string) => void> = [];
        const resource = new ResourceCarburetor<string, [string]>((_key: string) =>
            new Promise<string>(resolve => { pending.push(resolve); }));
        const first = resource.load('a');
        let cleared = false;

        resource.setData(Object.freeze({...resource.getData()}));
        resource.subscribe(() => {
            if (cleared || resource.getData().status !== EResourceStatus.Success) return;
            cleared = true;
            resource.clear();
        });
        pending[0]('secret');
        await first;

        expect(cleared).toBe(true);
        expect(resource.getData()).toMatchObject({status: EResourceStatus.Idle, data: undefined});

        void resource.load('a');
        expect(pending).toHaveLength(2);
        expect(resource.getData().data).toBeUndefined();
    });
});

describe('a clear() whose publication is refused', () => {
    test('lets go what it cancelled, leaves running what it did not reach, and can be repeated', async () => {
        const cache = new RefusingCache(() => new Promise<string>(() => undefined));
        const settled: string[] = [];

        void cache.load('a').then(() => { settled.push('a'); });
        void cache.load('b').then(() => { settled.push('b'); });
        const {entries} = cache.snapshot();

        Object.values(entries).forEach(entry => Object.freeze(entry));
        cache.setData({entries});
        cache.refuses = true;

        expect(() => cache.clear()).toThrow('publication refused');
        await nextTask();
        expect(settled).toEqual(['a']);

        cache.clear();
        await nextTask();
        expect(settled).toEqual(['a', 'b']);
        expect(cache.getData().entries).toEqual({});
    });
});
