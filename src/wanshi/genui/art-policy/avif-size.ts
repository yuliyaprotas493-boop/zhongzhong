/** Read bounded, unambiguous AVIF dimensions. Complex transforms keep the fallback frame. */
export function avifSize(header: string): {w:number;h:number} | undefined {
  const byte=(i:number)=>header.charCodeAt(i);
  const uint=(i:number)=>((byte(i)*256+byte(i+1))*256+byte(i+2))*256+byte(i+3);
  type Box={type:string; start:number; end:number};
  const boxes=(start:number,end:number): Box[] => {
    const out:Box[]=[];
    for (let i=start; i+8<=end && out.length<128;) {
      const n=uint(i); if (!Number.isSafeInteger(n) || n<8 || n>end-i) break;
      out.push({type:header.slice(i+4,i+8), start:i+8, end:i+n}); i+=n;
    }
    return out;
  };
  const roots=boxes(0,header.length);
  const brand=roots[0];
  if (brand?.type!=='ftyp'||header.slice(brand.start,brand.start+4)!=='avif') return;
  const unique=(items:Box[],type:string)=> {
    const hits=items.filter(x=>x.type===type);return hits.length===1?hits[0]:undefined;
  };
  const meta=unique(roots,'meta'); if (!meta) return;
  const iprp=unique(boxes(meta.start+4,meta.end),'iprp'); if (!iprp) return;
  const ipco=unique(boxes(iprp.start,iprp.end),'ipco'); if (!ipco) return;
  const props=boxes(ipco.start,ipco.end);
  // An irot/clap or multiple spatial extents merits the neutral fallback,
  // not a guess about which primary/thumbnail property wins.
  if (props.some(p=>p.type==='irot'||p.type==='clap'||p.type==='imir')) return;
  const ispe=unique(props,'ispe');
  if (!ispe || ispe.end-ispe.start!==12 || uint(ispe.start)!==0) return;
  const w=uint(ispe.start+4), h=uint(ispe.start+8);
  return w>0&&h>0&&w<=16000&&h<=16000?{w,h}:undefined;
}
