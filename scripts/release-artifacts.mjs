// Release evidence integrity (local provenance, not a cryptographic signature).
import {readFileSync,readdirSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {sha256} from './egi-rust-proof.mjs';
export function inventory(root){
 const entries={};
 function file(p){const f=resolve(root,p),st=lstatSync(f);if(!st.isFile()||st.isSymbolicLink())throw Error('Not a regular release file: '+p);entries[p]=sha256(readFileSync(f));}
 function walk(p){const st=lstatSync(resolve(root,p));if(!st.isDirectory()||st.isSymbolicLink())throw Error('Not a regular directory: '+p);for(const e of readdirSync(resolve(root,p)).sort()){const name=p+'/'+e;const s=lstatSync(resolve(root,name));if(s.isDirectory()&&!s.isSymbolicLink())walk(name);else file(name);}}
 walk('dist');file('Zhongzhong.html');
 for(const p of ['dist/index.html','dist/version.json','Zhongzhong.html'])if(!entries[p]||!lstatSync(resolve(root,p)).size)throw Error('Missing/empty release entry: '+p);
 return entries;
}
export function verifyInventory(root,expected){
 const actual=inventory(root);if(JSON.stringify(Object.entries(actual).sort())!==JSON.stringify(Object.entries(expected).sort()))throw Error('Release artifact inventory mismatch');return actual;
}
export function verifyWasmEvidence(root,binary){
 const read=p=>JSON.parse(readFileSync(resolve(root,p),'utf8'));
 const h=sha256(binary),a=read('release/egi-r3-evidence/a06-rust-wasm.json'),b=read('release/egi-r3-evidence/rs04/wasm-results.json');
 if(a.status!=='WASM_DIFFERENTIAL_PASS'||a.binarySha256!==h||b.mode!=='REAL_WASM'||b.binarySha256!==h)throw Error('Missing exact binary differential evidence');
 // The boot module embeds one base64 literal in each build form.
 const b64=Buffer.from(binary).toString('base64');
 if(!readFileSync(resolve(root,'Zhongzhong.html'),'utf8').includes(b64))throw Error('Standalone HTML missing verified WASM');
 if(!Object.keys(inventory(root)).some(p=>p.startsWith('dist/')&&p.endsWith('.js')&&readFileSync(resolve(root,p),'utf8').includes(b64)))throw Error('Hosted build missing verified WASM');
 return h;
}
