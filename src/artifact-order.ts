import type {Artifact} from '../shared/contracts.ts';

const settledStatuses=new Set(['accepted','complete','completed','done','closed','resolved','merged','cancelled','canceled','abandoned','rejected','superseded','archived','deprecated','retired']);
const normalized=(value:string|null)=>value?.trim().toLowerCase()??'';
function creationTime(a:Artifact):number|null{
 const value=a.data.date_created;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:$|T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$)/.test(value))return null;
 const timestamp=Date.parse(value),day=Date.parse(value.slice(0,10));
 return Number.isFinite(timestamp)&&Number.isFinite(day)&&new Date(day).toISOString().slice(0,10)===value.slice(0,10)?timestamp:null;
}
/** Catalog presentation only: unsettled first, newest creation within each group, then status.
 * Undeclared/invalid dates follow declared dates; equal facts preserve producer order. */
export function compareArtifacts(a:Artifact,b:Artifact):number{
 const settled=(record:Artifact)=>Number(['archived','superseded'].includes(record.lifecycle)||settledStatuses.has(normalized(record.status)));
 const group=settled(a)-settled(b);if(group)return group;
 const left=creationTime(a),right=creationTime(b);
 if(left!==right){if(left===null)return 1;if(right===null)return -1;return right-left;}
 const statusA=normalized(a.status),statusB=normalized(b.status);
 return statusA<statusB?-1:statusA>statusB?1:0;
}
