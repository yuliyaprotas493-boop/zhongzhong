import assert from 'node:assert/strict';
import { avifSize } from '../src/wanshi/genui/art-policy/avif-size.ts';
const uint=(n)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const str=(s)=>Buffer.from(s);
const box=(id,...data)=>{const body=Buffer.concat(data);return Buffer.concat([uint(body.length+8),str(id),body]);};
const make=(...properties)=>Buffer.concat([box('ftyp',str('avif'),uint(0),str('avif')),box('meta',uint(0),box('iprp',box('ipco',...properties)))]);
const ispe=(w,h)=>box('ispe',uint(0),uint(w),uint(h));
for (const [w,h] of [[480,210],[200,470],[330,330],[16000,16000]]) assert.deepEqual(avifSize(make(ispe(w,h)).toString('latin1')),{w,h});
for (const input of [make(),make(ispe(0,330)),make(ispe(16001,10)),make(ispe(480,210),ispe(210,480)),make(ispe(480,210),box('irot',Buffer.of(1))),make(ispe(480,210),box('clap')),make(ispe(480,210),box('imir')),box('ftyp',str('heic'),uint(0),str('mif1')),box('ispe',uint(0),uint(200),uint(200))]) assert.equal(avifSize(input.toString('latin1')),undefined);
const valid=make(ispe(480,210));for(let i=0;i<valid.length;i++)assert.equal(avifSize(valid.subarray(0,i).toString('latin1')),undefined);
for(let seed=1;seed<=200;seed++) {
 const noise=Buffer.from(Array.from({length:seed*97%613},(_,i)=>(i*31+seed*47)%256));
 assert.equal(avifSize(noise.toString('latin1')),undefined);
}
console.log('PASS:m14 bounded AVIF dimensions and fallback');
