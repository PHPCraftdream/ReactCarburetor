import {Suspense} from 'react';
import {AntiHookComponent, ResourceCache} from '@react-carburetor/core';

interface IUser {id: string; name: string}

const users = new ResourceCache<IUser, [string]>(async (id, signal) => {
    const response = await fetch(`/api/users/${id}`, {signal});
    if (!response.ok) throw new Error(`User request failed: ${response.status}`);
    return response.json() as Promise<IUser>;
});

// #region suspend
class UserName extends AntiHookComponent<{id: string}> {
    public render() {
        // Suspends while loading; a failure goes to the nearest error boundary.
        return <b>{this.suspendResource(users, this.props.id).name}</b>;
    }
}

export const UserCard = ({id}: {id: string}) => (
    <Suspense fallback={<i>Loading…</i>}>
        <UserName id={id}/>
    </Suspense>
);
// #endregion suspend
