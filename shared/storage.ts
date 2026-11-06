export const STORAGE_CATEGORIES = [
 {id:'notes',label:'Knowledge notes'},
 {id:'orchestration',label:'Orchestration records'},
 {id:'generated',label:'Runtime & generated'},
 {id:'git',label:'Git storage'},
 {id:'other',label:'Other files'}
] as const;
export type StorageCategory = typeof STORAGE_CATEGORIES[number]['id'];
export interface StorageUsage {
 workspaceId:string;
 state:'available'|'partial'|'unavailable';
 totalBytes:number|null;
 categories:{id:StorageCategory;bytes:number}[];
 files:number;
 skippedEntries:number;
 limits:('entry-limit'|'time-limit'|'depth-limit'|'excluded-entries'|'unreadable-or-changed'|'root-unavailable'|'measurement-unavailable')[];
 measuredAt:string;
}
