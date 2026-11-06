import {parseDocument} from 'yaml';
export interface MarkdownDocument {body:string;metadata:Record<string,unknown>|null;raw?:string;error?:string}
export function parseMarkdownDocument(text:string):MarkdownDocument {
 const match=/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
 if(!match)return {body:text,metadata:null};
 const result={body:text.slice(match[0].length),raw:match[1]};
 try{
  const document=parseDocument(match[1]);if(document.errors.length)throw new Error('INVALID_METADATA');
  const metadata=document.toJS({maxAliasCount:20});
  if(metadata!==null&&(typeof metadata!=='object'||Array.isArray(metadata)))throw new Error('INVALID_METADATA');
  return {...result,metadata:metadata??{}};
 }catch{return {...result,metadata:null,error:'Front matter could not be parsed. The original YAML is available below.'};}
}
