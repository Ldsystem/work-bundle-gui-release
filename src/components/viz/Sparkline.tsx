/** Fixed-size column sparkline; zero values keep a visible baseline so empty periods read as zero, not missing. */
export function Sparkline({values,label,width=112,height=28}:{values:number[];label:string;width?:number;height?:number}){
 const max=Math.max(1,...values),step=values.length?width/values.length:width,bar=Math.max(1,step-1.5);
 return <svg className="sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
  <line className="spark-base" x1="0" x2={width} y1={height-.5} y2={height-.5}/>
  {values.map((v,i)=>v>0&&<rect key={i} className="spark-bar" x={i*step} width={bar} y={height-1-Math.max(2,v/max*(height-2))} height={Math.max(2,v/max*(height-2))} rx=".75"/>)}
 </svg>;
}
