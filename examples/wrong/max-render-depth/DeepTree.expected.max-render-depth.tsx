import type {ReactNode} from 'react';

interface INodeProps {
    children?: ReactNode;
}

function Vein() {
    return <span>vein</span>;
}

function Leaf({children}: INodeProps) {
    return <span>leaf{children}</span>;
}

function Twig({children}: INodeProps) {
    return <span>twig{children}</span>;
}

function Branch({children}: INodeProps) {
    return <span>branch{children}</span>;
}

export function DeepTree() {
    return (
        // #region doc
        <Branch>
            <Twig>
                <Leaf/>
                <Leaf>
                    <Vein/>
                </Leaf>
            </Twig>
        </Branch>
        // #endregion doc
    );
}
