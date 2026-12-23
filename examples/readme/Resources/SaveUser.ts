import {ResourceCache} from '@react-carburetor/core';

interface IUser {id: string; name: string}

const request = async <T>(url: string, init: RequestInit): Promise<T> => {
    const response = await fetch(url, init);
    if (!response.ok) throw new Error(`Request failed: ${response.status}`);
    return response.json() as Promise<T>;
};

// #region save
export const users = new ResourceCache<IUser, [string]>(
    (id, signal) => request(`/api/users/${id}`, {signal})
);
export const team = new ResourceCache<IUser[], []>(
    (signal) => request('/api/team', {signal})
);
export const found = new ResourceCache<IUser[], [string, number]>(
    (query, page, signal) => request(`/api/users?q=${query}&page=${page}`, {signal})
);

export const renameUser = async (id: string, name: string): Promise<void> => {
    const saved = await request<IUser>(`/api/users/${id}`, {method: 'PUT', body: JSON.stringify({name})});

    // The server's answer is installed as is: readers show it at once, nothing is requested again.
    users.setAnswer([id], saved);
    // A loaded list gets the new row; with no list loaded yet nothing changes.
    team.updateAnswer([], list => list?.map(user => user.id === id ? saved : user));
    // Pages that show the user are stale now: one on screen is refetched at once, the others when read.
    found.invalidateWhere((_key, page) => page.data?.some(user => user.id === id) ?? false);
};
// #endregion save
