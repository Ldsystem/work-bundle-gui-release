import { z } from 'zod';

export const RUNTIME_IDENTITY_PATH='/api/runtime/identity';
const canonicalPath=z.string().min(1).max(4096).refine(value=>value.startsWith('/')&&!value.includes('\0')&&!value.includes('//')&&!value.split('/').some(part=>part==='.'||part==='..')&&(value==='/'||!value.endsWith('/')));
const instanceId=z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/);
export const runtimeIdentitySchema=z.object({schema_version:z.literal(1),pid:z.number().int().positive().max(2147483647),instance_id:instanceId}).strict();
export const runtimeHandleSchema=runtimeIdentitySchema.extend({origin:z.string().refine(value=>{const match=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(value);return !!match&&Number(match[1])<=65535}),installation_root:canonicalPath,config_root:canonicalPath}).strict();
export type RuntimeIdentity=z.infer<typeof runtimeIdentitySchema>;
export type RuntimeHandle=z.infer<typeof runtimeHandleSchema>;
export type RuntimeResult={ok:true;handle:RuntimeHandle}|{ok:false;reason:string};
export type EnsureResult={ok:true;handle:RuntimeHandle;status:'started'|'reused'}|{ok:false;reason:string};
