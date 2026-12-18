import { validShortScore } from '../schema/shortScore';

const RATE = 24000;
const TABLE_BITS = 11, TABLE_SIZE = 1 << TABLE_BITS, TABLE_MASK = TABLE_SIZE - 1;
let sine: Float32Array | undefined;
const sample = (p: number) => sine![p & TABLE_MASK]!;
const envelope = (x: number) => x*x*(3-2*x);

/** Wave tables and PCM are allocated only from the player's click. The dry,
 * brief, voice-bounded result is decoded by the same native media element
 * as a local file. No audio context, fetch, random globals or hidden playback. */
function* scoreFrames(value: unknown): Generator<void, ArrayBuffer | undefined> {
  if (!validShortScore(value)) return;
  sine ??= Float32Array.from({length:TABLE_SIZE},(_,i)=>Math.sin(i*2*Math.PI/TABLE_SIZE));
  const endMs = value.reduce((last,[t,d]) => Math.max(last,t+d),0);
  const n = Math.ceil((endMs+60)*RATE/1000);
  const pcm = new Float32Array(n);
  for (const [t,d,p,l,voice] of value) {
    const start = Math.round(t*RATE/1000), len = Math.round(d*RATE/1000);
    const freq = 440*2**((p-69)/12);
    const step = freq*TABLE_SIZE/RATE;
    const swell = voice === 'air' || voice === 'tone';
    const attack = Math.min(len*.24,RATE*(voice === 'air' ? .10 : swell ? .045 : .009));
    const release = Math.min(len*.46,RATE*(swell ? .22 : .14));
    const decay = voice === 'pluck' ? 1-3/len : voice === 'bell' ? 1-2.2/len : 1;
    let tail=1, rnd=(p*0x9e3779b9+t*0xc6ef3721)|1, wind=0;
    for (let i=0;i<len;i++) {
      const phase=i*step;
      const fundamental=sample(phase);
      let signal: number;
      if (voice === 'pluck') signal=.74*fundamental+.17*sample(2*phase)+.09*tail*sample(3*phase);
      else if (voice === 'bell') signal=.63*fundamental+.24*tail*sample(2.71*phase)+.13*tail*sample(4.03*phase);
      else if (voice === 'air') {
        rnd ^= rnd<<13; rnd ^= rnd>>>17; rnd ^= rnd<<5;
        wind+=.12*((rnd/2147483648)-wind);
        signal=.49*fundamental+.16*sample(2*phase)+.35*wind;
      } else signal=.83*fundamental+.11*sample(2*phase)+.06*sample(3*phase);
      const gain=envelope(Math.min(1,i/attack,(len-1-i)/release));
      pcm[start+i]=(pcm[start+i]??0)+signal*l*gain*tail*.26;
      tail*=decay;
      if ((i&32767)===32767) yield;
    }
    yield;
  }
  const wav=new ArrayBuffer(44+n*2), view=new DataView(wav);
  function chars(at:number,s:string){for(let i=0;i<s.length;i++)view.setUint8(at+i,s.charCodeAt(i));}
  chars(0,'RIFF');view.setUint32(4,wav.byteLength-8,true);chars(8,'WAVE');
  chars(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,RATE,true);view.setUint32(28,RATE*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
  chars(36,'data');view.setUint32(40,n*2,true);
  let previous=0, highPass=0;
  for(let i=0;i<n;i++){
    const x=pcm[i]??0;
    highPass=x-previous+.997*highPass;previous=x;
    // Soft-knee headroom even at six coincident maximum-level notes.
    view.setInt16(44+i*2,Math.round(32767*.9*highPass/(1+Math.abs(highPass))),true);
    if ((i&65535)===65535) yield;
  }
  return wav;
}

/** Offline verification consumes the same PCM kernel synchronously. */
export function shortScoreWav(value: unknown): ArrayBuffer | undefined {
  const frames=scoreFrames(value);
  for (;;) { const next=frames.next(); if (next.done) return next.value; }
}

/** Yield between small DSP blocks instead of occupying the reader's UI. */
export async function renderShortScoreWav(value: unknown, signal?: AbortSignal): Promise<ArrayBuffer | undefined> {
  const frames=scoreFrames(value);
  let deadline=performance.now()+7;
  for (;;) {
    if (signal?.aborted) return;
    const next=frames.next();
    if (next.done) return next.value;
    if (performance.now()>=deadline) {
      await new Promise<void>(resume=>setTimeout(resume,0));
      deadline=performance.now()+7;
    }
  }
}
