import {z} from 'zod';
import {workspaceIdSchema,workspaceViewSchema} from './navigation.ts';
export const browserObservationSchema=z.discriminatedUnion('view',[
 z.object({view:z.literal('dashboard')}).strict(),
 z.object({view:z.literal('workspace'),workspaceId:workspaceIdSchema,operation:workspaceViewSchema,detail:z.boolean().optional()}).strict()
]);
export type BrowserObservation=z.infer<typeof browserObservationSchema>;
export function parseObservation(params:URLSearchParams):BrowserObservation|undefined{
 const entries=[...params];if(!entries.length)return undefined;
 if(new Set(entries.map(([key])=>key)).size!==entries.length)throw new Error('INVALID_OBSERVATION');
 const value:Record<string,unknown>=Object.fromEntries(entries);
 if(value.detail!==undefined){if(value.detail!=='true'&&value.detail!=='false')throw new Error('INVALID_OBSERVATION');value.detail=value.detail==='true';}
 return browserObservationSchema.parse(value);
}
export function activityTimestamp(value:unknown):number{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return -Infinity;
 const day=new Date(value.slice(0,10)+'T00:00:00Z');if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==value.slice(0,10))return -Infinity;
 const time=Date.parse(value.replace(/\.(\d+)(?=Z|[+-]\d{2}:\d{2}$)/,(_,digits:string)=>'.'+digits.slice(0,3)));return Number.isFinite(time)?time:-Infinity;
}
export type ProjectionKind='registry'|'summary'|'detail'|z.infer<typeof workspaceViewSchema>;
export function projectionFor(query:BrowserObservation|'registry'|undefined,id:string):ProjectionKind{
 if(query===undefined)return 'detail';if(query==='registry')return 'registry';
 if(query.view==='dashboard')return 'summary';if(query.workspaceId!==id)return 'registry';
 if(query.operation==='repository')return 'registry';if(query.detail)return 'detail';return query.operation;
}
