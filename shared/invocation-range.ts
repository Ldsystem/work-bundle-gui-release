import type {InvocationRange} from './contracts.ts';
export const INVOCATION_INSTANT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/** Milliseconds for an exact UTC instant `YYYY-MM-DDTHH:MM:SS(.sss)?Z`; null when malformed or a non-existent calendar time. */
export function invocationInstant(value:unknown):number|null{
 if(typeof value!=='string'||!INVOCATION_INSTANT.test(value))return null;
 const t=Date.parse(value);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===value.slice(0,19)?t:null;
}
/** Inclusive range with from <= to; anything else throws INVALID_RANGE. */
export function invocationRange(from:unknown,to:unknown):InvocationRange{
 const a=invocationInstant(from),b=invocationInstant(to);if(a===null||b===null||a>b)throw new Error('INVALID_RANGE');
 return {from:from as string,to:to as string};
}
