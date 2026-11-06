/// <reference types="vite/client" />
import { Editor, DiffEditor, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import CssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import { useColorScheme } from '../theme.ts';

// Local ESM worker bundles prevent the wrapper's default CDN loader.
self.MonacoEnvironment={getWorker(_id,label){
 if(label==='json')return new JsonWorker();if(['css','scss','less'].includes(label))return new CssWorker();
 if(['html','handlebars','razor'].includes(label))return new HtmlWorker();
 if(['typescript','javascript'].includes(label))return new TsWorker();return new EditorWorker();
}};
loader.config({monaco});
const options:monaco.editor.IStandaloneEditorConstructionOptions={readOnly:true,domReadOnly:true,minimap:{enabled:false},scrollBeyondLastLine:false,automaticLayout:true,fontSize:13,wordWrap:'on',contextmenu:false,renderValidationDecorations:'off'};
export function languageFor(path:string){const ext=path.split('.').pop()?.toLowerCase();return ({ts:'typescript',tsx:'typescript',js:'javascript',jsx:'javascript',java:'java',json:'json',yaml:'yaml',yml:'yaml',md:'markdown',py:'python',sh:'shell',css:'css',html:'html',sql:'sql',xml:'xml'} as Record<string,string>)[ext??'']??'plaintext';}
export default function CodeViewer({text,path,original}:{text:string;path:string;original?:string}){
 const theme=useColorScheme()==='light'?'vs':'vs-dark';
 return <div className="code-editor" data-testid="code-viewer" aria-label="Read-only code viewer">
  {original===undefined?<Editor height="100%" language={languageFor(path)} value={text} theme={theme} options={options} loading={<p>Loading local code viewer…</p>}/>:<DiffEditor height="100%" language={languageFor(path)} original={original} modified={text} theme={theme} options={{...options,originalEditable:false,renderSideBySide:false}} loading={<p>Loading local diff viewer…</p>}/>}
 </div>;
}
