import type {MouseEvent} from 'react';

/**
 * Pointer convenience for selectable rows: a click anywhere on the row selects it. The row's own button
 * stays the keyboard and assistive-technology control, so clicks on controls and text selections are ignored.
 */
export const rowClick=(select:()=>void)=>(event:MouseEvent)=>{
 if((event.target as Element).closest('button,a')||window.getSelection()?.toString())return;
 select();
};
