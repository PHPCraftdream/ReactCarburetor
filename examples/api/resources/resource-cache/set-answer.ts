import {ResourceCache} from '@react-carburetor/core';

interface Profile {
    id: string;
    name: string;
}

declare function fetchProfile(id: string): Promise<Profile>;
declare function saveProfile(id: string, name: string): Promise<Profile>;

export const profiles = new ResourceCache<Profile, [string]>((id: string) => fetchProfile(id));

export const renameProfile = async (id: string, name: string): Promise<void> => {
    const saved = await saveProfile(id, name);

    // Readers of the entry show the saved profile at once; no second request is made.
    profiles.setAnswer([id], saved);
};
