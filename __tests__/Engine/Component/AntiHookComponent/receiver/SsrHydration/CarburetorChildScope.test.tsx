import * as React from 'react';
import {fireEvent, render} from '@testing-library/react';
import {CarburetorChildScope, CarburetorContext, CarburetorProvider,
    CarburetorScope, ICarburetorToken, carburetorToken} from '@/Carburetor';

const Opened = ({token}: {token: ICarburetorToken<unknown>}): React.ReactElement => {
    const [open, setOpen] = React.useState(false);

    return open
        ? <CarburetorChildScope tokens={[token]}><Consumer token={token}/></CarburetorChildScope>
        : <button onClick={() => setOpen(true)}>open</button>;
};

const Consumer = ({token}: {token?: ICarburetorToken<unknown>}): null => {
    const scope = React.useContext(CarburetorContext);
    if (scope === null) throw new Error('parent missing');
    if (token !== undefined) scope.get(token);
    return null;
};

describe('CarburetorChildScope', () => {
    test('stable under StrictMode and disposes its local values on unmount', () => {
        const parent = new CarburetorScope();
        const children: string[] = [];
        const token = carburetorToken(() => ({dispose: () => { children.push('done'); }}), 'scope-react/dispose');
        const rendered = render(
            <React.StrictMode><CarburetorChildScope tokens={[token]}><Consumer token={token}/>
            </CarburetorChildScope></React.StrictMode>, {
            wrapper: ({children}) => <CarburetorProvider scope={parent}>{children}</CarburetorProvider>,
        });
        rendered.unmount();
        expect(children).toEqual(['done']);
    });

    // React 18 flushes a click's effects, StrictMode's replay included, before the render that hands
    // out the child scope, so the first scope is disposed while it is still in the boundary's state.
    test('never hands out a disposed scope when a click opens it under StrictMode', () => {
        const parent = new CarburetorScope();
        const token = carburetorToken(() => ({}), 'scope-react/opened');
        const rendered = render(<React.StrictMode><Opened token={token}/></React.StrictMode>, {
            wrapper: ({children}) => <CarburetorProvider scope={parent}>{children}</CarburetorProvider>,
        });

        fireEvent.click(rendered.getByRole('button'));
        rendered.unmount();
    });

    test('errors without a parent scope', () => {
        const error = rstest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            expect(() => render(<CarburetorChildScope tokens={[]}>
                <Consumer/>
            </CarburetorChildScope>)).toThrow(/parent scope/);
        } finally { error.mockRestore(); }
    });
});
