import {ResourceCache} from '@react-carburetor/core';

interface Profile {
    id: string;
    name: string;
}

declare function fetchProfile(id: string): Promise<Profile>;
declare function fetchTeam(): Promise<Profile[]>;
declare function saveProfile(id: string, name: string): Promise<Profile>;

export const profiles = new ResourceCache<Profile, [string]>((id: string) => fetchProfile(id));

export const team = new ResourceCache<Profile[], []>(() => fetchTeam());

export const renameProfile = async (id: string, name: string): Promise<void> => {
    const saved = await saveProfile(id, name);

    // Readers of the entry show the saved profile at once; no second request is made.
    profiles.setAnswer([id], saved);
    // A list that holds the profile gets the new row. With no list loaded yet, nothing changes.
    team.updateAnswer([], list => list?.map(profile => profile.id === id ? saved : profile));
};
