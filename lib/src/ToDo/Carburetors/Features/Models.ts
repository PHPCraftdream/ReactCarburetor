import {IDict} from "../../../Carburetor/index";
import {ETheme} from "../../Models/Enums/ETheme";

export interface IServerData {
    latency: number;
    failNext: boolean;
    answered: number;
    aborted: number;
}

export interface INotice {
    id: string;
    text: string;
}

export interface INoticeData {
    items: IDict<INotice>;
    order: string[];
}

export interface ISettingsData {
    theme: ETheme;
    compact: boolean;
}

export interface IDraftData {
    title: string;
    notes: string;
}

export interface ITraceData {
    entries: string[];
}
