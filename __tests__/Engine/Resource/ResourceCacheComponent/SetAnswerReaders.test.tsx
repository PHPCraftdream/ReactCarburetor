import {act, Suspense} from 'react';
import {render} from '@testing-library/react';
import {AntiHookComponent, ResourceCache} from '@/Carburetor';

interface IUser {
    name: string;
}

/** A cache whose loader never answers unless the test does. */
const makeCache = () => {
    const pending: Array<{resolve: (user: IUser) => void; signal: AbortSignal}> = [];
    const cache = new ResourceCache<IUser, [string]>((_id: string, signal: AbortSignal) =>
        new Promise<IUser>(resolve => { pending.push({resolve, signal}); }));

    return {cache, pending};
};

describe('components reading an entry set by setAnswer', () => {
    test('a useResource reader shows the answer without a second request', async () => {
        const {cache, pending} = makeCache();

        class Name extends AntiHookComponent<{id: string}> {
            render() {
                const user = this.useResource(cache, this.props.id);

                return <span>{user.isSuccess ? user.data?.name : 'loading'}</span>;
            }
        }

        const {container, unmount} = render(<Name id="a"/>);

        expect(container.textContent).toEqual('loading');
        expect(pending).toHaveLength(1);

        await act(async () => { cache.setAnswer(['a'], {name: 'Ann'}); });
        expect(container.textContent).toEqual('Ann');

        // The cancelled request answers late, and nobody listens.
        await act(async () => { pending[0].resolve({name: 'Old'}); });
        expect(container.textContent).toEqual('Ann');
        expect(pending).toHaveLength(1);
        unmount();
    });

    test('invalidateWhere makes only the matching reader on screen fetch again', async () => {
        const {cache, pending} = makeCache();

        class Name extends AntiHookComponent<{id: string}> {
            render() {
                return <span>{this.useResource(cache, this.props.id).data?.name}</span>;
            }
        }

        cache.setAnswer(['a'], {name: 'Ann'});
        cache.setAnswer(['b'], {name: 'Ben'});
        const {container, unmount} = render(<><Name id="a"/><Name id="b"/></>);

        expect(pending).toHaveLength(0);
        await act(async () => { cache.invalidateWhere(key => key === 'b'); });

        expect(pending).toHaveLength(1);
        await act(async () => { pending[0].resolve({name: 'Bill'}); });
        expect(container.textContent).toEqual('AnnBill');
        unmount();
    });

    test('a suspended reader wakes although the loader never answers', async () => {
        const {cache, pending} = makeCache();

        class Name extends AntiHookComponent<{id: string}> {
            render() {
                return <span>{this.suspendResource(cache, this.props.id).name}</span>;
            }
        }

        const {container, unmount} = render(<Suspense fallback={<i>wait</i>}><Name id="a"/></Suspense>);

        expect(container.textContent).toEqual('wait');

        await act(async () => { cache.setAnswer(['a'], {name: 'Ann'}); });
        expect(container.querySelector('span')?.textContent).toEqual('Ann');
        expect(container.querySelector('i')).toBeNull();
        expect(pending).toHaveLength(1);
        expect(pending[0].signal.aborted).toBe(true);
        unmount();
    });
});
