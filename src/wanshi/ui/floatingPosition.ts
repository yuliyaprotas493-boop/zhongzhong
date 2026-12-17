/** Position a context menu within the visible viewport; prefer above the invocation. */
export function contextPosition(x:number,y:number,width:number,height:number,viewport:{left:number;top:number;width:number;height:number},edge=8,gap=10) {
  const left=viewport.left+edge, top=viewport.top+edge;
  const right=Math.max(left,viewport.left+viewport.width-width-edge);
  const bottom=Math.max(top,viewport.top+viewport.height-height-edge);
  const above=y-height-gap, below=y+gap;
  const preferred=above>=top?above:below<=bottom?below:y-top>=viewport.top+viewport.height-y?above:below;
  return {left:Math.max(left,Math.min(x,right)),top:Math.max(top,Math.min(preferred,bottom))};
}
