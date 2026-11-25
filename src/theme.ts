import {useSyncExternalStore} from 'react';

export type ColorScheme='light'|'dark';
/** `null` means no stored choice: the theme follows the operating system. */
export type ThemePreference=ColorScheme|null;
type PreferenceStorage=Pick<Storage,'getItem'|'setItem'>;

export const THEME_STORAGE_KEY='workbundle.theme';
const SYSTEM_LIGHT='(prefers-color-scheme: light)';
export const THEME_COLOR:Record<ColorScheme,string>={dark:'#060B14',light:'#F8FAFC'};

export const parsePreference=(value:unknown):ThemePreference=>value==='light'||value==='dark'?value:null;
export const resolveTheme=(preference:ThemePreference,systemLight:boolean):ColorScheme=>preference??(systemLight?'light':'dark');
/** The toggle flips what is on screen and records it as an explicit choice. */
export const toggledPreference=(resolved:ColorScheme):ColorScheme=>resolved==='dark'?'light':'dark';

export function readPreference(storage:PreferenceStorage|undefined):ThemePreference{
 try{return parsePreference(storage?.getItem(THEME_STORAGE_KEY));}catch{return null;}
}
export function writePreference(storage:PreferenceStorage|undefined,preference:ColorScheme):void{
 try{storage?.setItem(THEME_STORAGE_KEY,preference);}catch{/* private mode or blocked storage: the choice lasts for this page only */}
}

const browser=typeof window!=='undefined';
const storage=():Storage|undefined=>{try{return browser?window.localStorage:undefined;}catch{return undefined;}};
const media=browser?window.matchMedia?.(SYSTEM_LIGHT):undefined;
let preference:ThemePreference=readPreference(storage());
let systemLight=media?.matches??false;
const listeners=new Set<()=>void>();

const currentTheme=():ColorScheme=>resolveTheme(preference,systemLight);

/** Writes the resolved theme to `<html data-theme>` (the token selector) and the browser `theme-color`. */
export function applyTheme():void{
 if(typeof document==='undefined')return;
 const theme=currentTheme();
 document.documentElement.dataset.theme=theme;
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',THEME_COLOR[theme]);
}
const publish=()=>{applyTheme();for(const listener of listeners)listener();};

media?.addEventListener('change',event=>{systemLight=event.matches;if(!preference)publish();});

export function setTheme(next:ColorScheme):void{preference=next;writePreference(storage(),next);publish();}
const subscribe=(listener:()=>void)=>{listeners.add(listener);return ()=>{listeners.delete(listener);};};

/** The resolved scheme; consumers that cannot read CSS (WebGL, Monaco) follow it. */
export const useColorScheme=():ColorScheme=>useSyncExternalStore(subscribe,currentTheme,()=>'dark');
export function useTheme():{scheme:ColorScheme;toggle:()=>void}{
 const scheme=useColorScheme();
 return {scheme,toggle:()=>setTheme(toggledPreference(currentTheme()))};
}
