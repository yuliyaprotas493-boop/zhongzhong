/** Presentation only. Preserve source order and never crop, hide or invent content. */
export type GalleryItemMeasure = { ratio?: number; caption?: string; available: boolean };
export type GalleryPlan = { kind: 'single' | 'grid' | 'list' | 'paged'; spans: number[] };
export function galleryPlan(items: readonly GalleryItemMeasure[], width: number, context: 'story'|'reply' = 'story'): GalleryPlan {
  const n = items.length;
  const spans = Array<number>(n).fill(12);
  if (n <= 1) return { kind: 'single', spans };
  const reply = context==='reply';
  if (reply && n>5) return {kind:'paged',spans};
  if (items.some(i => !i.available || (i.caption?.length ?? 0) > 56)) return { kind: 'list', spans };
  // Sequential viewing is more compact than stacking many plates. Small comparative groups remain grids.
  if (!reply && (n >= 4 || (n === 3 && items.every(i => (i.ratio ?? 1) <= .85)))) return { kind: 'paged', spans };
  const w = Math.max(200, Number.isFinite(width) ? width : 360);
  const ratios = items.map(i => typeof i.ratio === 'number' && Number.isFinite(i.ratio) && i.ratio > 0 ? Math.max(.28, Math.min(4, i.ratio)) : 1.33);
  // Optimize consecutive rows, preferring useful image size and avoiding orphaned portraits.
  const best = Array<number>(n+1).fill(Infinity), next = Array<number>(n).fill(1);
  best[n] = 0;
  for (let i=n-1;i>=0;i--) {
    let sum=0;
    for (let k=1;k<=Math.min(4,n-i);k++) {
      sum+=ratios[i+k-1]!;
      const height=(w-8*(k-1))/sum;
      if(k>1 && (height<94 || ratios.slice(i,i+k).some(r=>r*height<90))) continue;
      const cost=Math.abs(Math.log(Math.min(height,320)/Math.min(190,w*.46))) + (k===1 && ratios[i]!<1.5 ? 1.2 : 0) + .22;
      if(cost+best[i+k]!<best[i]!) {best[i]=cost+best[i+k]!;next[i]=k;}
    }
  }
  // Small comparisons are useful inline, but don't stack a whole album
  // above every answer. Reuse the same intrinsic-size scoring as the story.
  if (reply) {
    let rows=0;
    for(let i=0;i<n;i+=next[i]!) rows++;
    if (rows>2) return {kind:'paged',spans};
  }
  for(let i=0;i<n;) {
    const k=next[i]!;
    const group=ratios.slice(i,i+k), total=group.reduce((a,b)=>a+b,0);
    let left=12;
    group.forEach((r,j)=>{const s=j===k-1?left:Math.min(left-(k-j-1)*2,Math.max(2,Math.round(r/total*12)));spans[i+j]=s;left-=s;});
    i+=k;
  }
  return {kind:'grid',spans};
}
