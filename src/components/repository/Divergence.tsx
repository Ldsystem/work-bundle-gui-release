/**
 * Ahead/behind against a base, GitHub-compare style: behind grows left of the centre line, ahead grows
 * right. `scale` is the largest count shared by every row. Visible counts carry the meaning; the bar is decorative.
 */
export function Divergence({ahead,behind,scale,base}:{ahead:number;behind:number;scale:number;base:string}){
 const width=(n:number)=>n?Math.max(8,Math.min(100,n/Math.max(scale,1)*100))+'%':'0';
 return <span className="divergence">
  <span className="divergence-bar" aria-hidden="true"><span className="divergence-side is-behind"><i style={{width:width(behind)}}/></span><span className="divergence-side is-ahead"><i style={{width:width(ahead)}}/></span></span>
  <span className="divergence-counts mono"><span className="is-behind"><span aria-hidden="true">↓</span>{behind}<span className="sr-only"> behind {base}</span></span><span className="is-ahead"><span aria-hidden="true">↑</span>{ahead}<span className="sr-only"> ahead of {base}</span></span></span>
 </span>;
}
