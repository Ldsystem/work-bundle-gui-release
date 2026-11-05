import type {Artifact,Relationship,Unresolved} from '../shared/contracts.ts';
import {evidenceLinks} from './references.ts';
import {ContentStore,validateRelative} from './safe-read.ts';
import type {Catalog,SourceMember} from './orchestration.ts';

/** Resolve authored links only; outcomes never imply products or ownership. */
export function taskPlanPresentation(artifacts:Artifact[],catalog:Catalog,workspaceId:string,store:ContentStore,members:SourceMember[],expandFiles:boolean){
 const relationships:Relationship[]=[],unresolved:Unresolved[]=[];
 const admitted=artifacts.map(a=>({path:a.path,contentRef:a.contentRef}));
 for(const a of artifacts.filter(a=>a.family==='task-plan')){
  if(Array.isArray(a.data.related_artifacts)){
   const links=evidenceLinks({schema_version:2,evidence:a.data.related_artifacts.map(ref=>({...ref,relation:'observes'}))},workspaceId,catalog,artifacts,[],admitted,[]);
   for(const link of links){
    const target=link.contentRef?artifacts.find(target=>target.contentRef===link.contentRef):undefined;
    a.references.push({label:link.label,kind:target?.family??'orchestration-artifact',sourceScope:'workspace',contentRef:link.contentRef,...(target?{artifactTarget:{path:target.path,family:target.family}}:{reason:link.reason??'Related artifact unavailable'})});
    if(target)relationships.push({source:a.path,target:target.path,field:'related_artifacts'});
    else unresolved.push({source:a.path,field:'related_artifacts',targetId:link.label,reason:link.reason??'Related artifact unavailable'});
   }
  }
  if(!Array.isArray(a.data.products))continue;
  for(const product of a.data.products){
   const label=String(product.repository_id)+'/'+String(product.path),member=members.find(m=>m.id===product.repository_id);
   try{
    validateRelative(product.path);
    if(!member)throw Error();
    if(product.commit!==undefined){
     if(!/^[a-f0-9]{40}$/.test(product.commit))throw Error();
     a.references.push({label:label+' @ '+product.commit,kind:'product-revision',sourceScope:member.id,repositoryTarget:{repositoryId:member.id,path:product.path,commit:product.commit}});
    }else if(expandFiles){
     const ref=store.register(member.root,product.path,'project-file',label,member.id);
     a.references.push({label,kind:'project-file',sourceScope:member.id,contentRef:ref,...(!ref?{reason:'Current product unavailable or excluded'}:{})});
    }
   }catch{a.references.push({label,kind:'product',sourceScope:String(product.repository_id),reason:'Product repository or path unavailable or excluded'});}
  }
 }
 return {relationships,unresolved};
}
