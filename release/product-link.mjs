// Helper of verify-release.sh only. Local evidence, NOT a signature or approval.
import {existsSync,lstatSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {deepStrictEqual as same,ok} from 'node:assert'
import {inventory,verifyInventory,verifyWasmEvidence} from '../scripts/release-artifacts.mjs'
import {sourceDigest,sha256,verifiedBinary} from '../scripts/egi-rust-proof.mjs'
const root=process.cwd(), stage=process.argv[2], raw=p=>readFileSync(p), data=p=>JSON.parse(raw(p))
const write=(name,value)=>writeFileSync(name,JSON.stringify(value,null,2)+'\n')
const log='release-evidence/', before=log+'pre-browser-inventory.json'
const egi=process.env.VITE_EGI_RUST==='1', sgr=process.env.VITE_SGR_AUDIT==='1'
const expectedSgr='aaa935ef5c0f73d61ddbae00be78c25404869a2ec163df7d520c1ed559de87a8'
const extras={}
function bind(path) {
 const t=lstatSync(path)
 if(t.isDirectory())for(const sub of readdirSync(path).sort())bind(path+'/'+sub)
 else {ok(t.isFile(),'not a regular input: '+path);extras[path]=sha256(raw(path))}
}
for(const item of readdirSync('release').sort())if(/\.(mjs|ts|py|sh)$/.test(item)||item==='r22')bind('release/'+item)
const inputs={egi,sgr,source:sourceDigest(root),extras}
if(stage==='inputs'){write(log+'inputs.json',inputs);process.exit(0)}
same(data(log+'inputs.json'),inputs,'Release inputs changed during acceptance')
const hashes=inventory(root), files=Object.keys(hashes), single=raw('Zhongzhong.html')
const sgrFiles=files.filter(p=>p.startsWith('dist/assets/r22/'))
if(sgr){
 const wanted=['compat.mjs','observer.mjs','pkg/sgr_stream.js','pkg/sgr_stream_bg.wasm','worker-client.mjs','worker-endpoint.mjs','worker-server.mjs']
 same(sgrFiles.sort(),wanted.map(n=>'dist/assets/r22/'+n).sort(),'Unexpected SGR assets')
 for(const n of wanted)same(hashes['dist/assets/r22/'+n],extras['release/r22/'+n])
 same(hashes['dist/assets/r22/pkg/sgr_stream_bg.wasm'],expectedSgr)
}else same(sgrFiles,[],'SGR assets present when disabled')
ok(!single.includes('r22/observer.mjs')&&!single.includes('sgr_stream_bg.wasm'),'SGR must be absent from standalone')
const egiHash=egi?verifyWasmEvidence(root,verifiedBinary(root)):null
if(!egi)for(const p of files.filter(p=>p.endsWith('.js')||p==='Zhongzhong.html'))
 ok(!raw(p).includes('AGFzbQEAAAA'),'Unexpected embedded WASM when EGI off: '+p)
const snapshot={...inputs,egiHash,sgrHash:sgr?expectedSgr:null,hashes}
if(stage==='snapshot'){write(before,snapshot);console.log(egiHash||'off',sgr?expectedSgr:'off');process.exit(0)}
same(stage,'verify')
const initial=data(before)
verifyInventory(root,initial.hashes)
same(initial,snapshot)
const browser=data(log+'app-binding.json')
ok(browser.passed && browser.sameHistory && browser.productionApproved===false)
same(browser.standalone,hashes['Zhongzhong.html'])
same(browser.egi,egiHash)
same(browser.rows.map(r=>r.scope),sgr?['normal','missing','normal','single']:['control','single'])
same(browser.hashes,Object.fromEntries(files.filter(p=>p.startsWith('dist/')).map(p=>[p.slice(5),hashes[p]])))
console.log('Input, built artifact, browser and WASM evidence matched. Manual release still required.')
