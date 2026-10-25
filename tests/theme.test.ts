import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readPreference, resolveTheme, THEME_COLOR, THEME_STORAGE_KEY, toggledPreference, writePreference} from '../src/theme.ts';

test('the pre-render script in index.html uses the same storage key and theme colours as the store',()=>{
 const html=readFileSync(new URL('../src/index.html',import.meta.url),'utf8');
 const script=/<script>([\s\S]*?)<\/script>/.exec(html)?.[1]??'';
 assert.ok(script.includes(`'${THEME_STORAGE_KEY}'`),'storage key');
 assert.ok(script.includes(`'${THEME_COLOR.light}'`)&&script.includes(`'${THEME_COLOR.dark}'`),'theme colours');
 assert.ok(html.indexOf('<script>')<html.indexOf('<script type="module"'),'runs before the module');
});

const memory=(initial:Record<string,string>={})=>{const values=new Map(Object.entries(initial));return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},values};};

test('without a stored preference the theme follows the system',()=>{
 const preference=readPreference(memory());
 assert.equal(preference,null);
 assert.equal(resolveTheme(preference,true),'light');
 assert.equal(resolveTheme(preference,false),'dark');
});

test('a stored preference overrides the system in both directions',()=>{
 assert.equal(resolveTheme(readPreference(memory({[THEME_STORAGE_KEY]:'dark'})),true),'dark');
 assert.equal(resolveTheme(readPreference(memory({[THEME_STORAGE_KEY]:'light'})),false),'light');
});

test('toggling flips the resolved theme and stores it as an explicit choice',()=>{
 const storage=memory();
 const fromDark=toggledPreference(resolveTheme(readPreference(storage),false));
 writePreference(storage,fromDark);
 assert.equal(storage.values.get(THEME_STORAGE_KEY),'light');
 assert.equal(resolveTheme(readPreference(storage),false),'light');
 const fromLight=toggledPreference(resolveTheme(readPreference(storage),false));
 writePreference(storage,fromLight);
 assert.equal(storage.values.get(THEME_STORAGE_KEY),'dark');
 assert.equal(resolveTheme(readPreference(storage),true),'dark','the explicit dark choice survives a light system');
});

test('invalid stored values and unavailable storage fall back to the system',()=>{
 for(const value of ['system','LIGHT','','{"theme":"light"}'])assert.equal(readPreference(memory({[THEME_STORAGE_KEY]:value})),null,value);
 const blocked={getItem:()=>{throw new Error('SecurityError');},setItem:()=>{throw new Error('QuotaExceededError');}};
 assert.equal(readPreference(blocked),null);
 assert.doesNotThrow(()=>writePreference(blocked,'light'));
 assert.equal(readPreference(undefined),null);
});
