// Assemble a blinded pair from *captured* first outputs; this does not call models or judge aesthetics.
// node ... tests/gae09/pair.mjs pair.json output-dir
// See README for manifest shape. Do not place API keys or private player data in this input.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {randomInt} from 'node:crypto';
import {cases} from './cases.mjs';
import {audit,sha} from './audit.mjs';
const [file,dest]=process.argv.slice(2);if(!file||!dest)throw Error('usage: pair.mjs PAIR_JSON OUTPUT_DIRECTORY');
const spec=JSON.parse(readFileSync(file,'utf8'));const scenario=cases.find(c=>c.id===spec.caseId);if(!scenario)throw Error('unknown caseId');
if(!Array.isArray(spec.runs)||spec.runs.length!==2)throw Error('exactly two runs required');
if(!spec.conditions||typeof spec.conditions.model!=='string'||!spec.conditions.model.trim()||!spec.conditions.settings||typeof spec.conditions.settings!=='object'||!spec.conditions.viewport||!spec.conditions.skin||!spec.conditions.historyHash)throw Error('shared conditions required: model/settings/viewport/skin/historyHash');
const dir=resolve(dest);mkdirSync(dir,{recursive:false});const order=randomInt(2)?[1,0]:[0,1];const key=[];const publicRows=[];
for(const [i,index] of order.entries()){
 const run=spec.runs[index];if(!run.version||!run.status||!run.request)throw Error('each run requires version, status and request file');
 const input=resolve(dirname(file),run.request);const request=readFileSync(input,'utf8');
 const id=i===0?'X':'Y';let raw='',diagnostics={status:'missing-output',humanReview:'not-started'};
 if(run.raw){raw=readFileSync(resolve(dirname(file),run.raw),'utf8');diagnostics=audit(raw,scenario.phase,scenario.genre);writeFileSync(join(dir,id+'-raw.txt'),raw,{flag:'wx'});}
 if(run.status==='captured'&&!raw.trim())throw Error('captured requires nonempty raw');
 let screenshotHash=null;if(run.screenshot){const src=resolve(dirname(file),run.screenshot);const bytes=readFileSync(src);if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('screenshot must be PNG');screenshotHash=sha(bytes);copyFileSync(src,join(dir,id+'.png'));}
 key.push({id,version:run.version,requestHash:sha(request),screenshotHash,diagnostics,status:run.status});
 publicRows.push({id,status:run.status,rawAvailable:!!raw.trim(),screenshotAvailable:!!run.screenshot});
}
writeFileSync(join(dir,'review.json'),JSON.stringify({caseId:scenario.id,input:scenario.input,conditions:spec.conditions,runs:publicRows,review:{preferred:null,composition:null,literary:null,interaction:null,notes:''}},null,2));
writeFileSync(join(dir,'unblind.json'),JSON.stringify({caseId:scenario.id,runs:key,note:'Conditions and first-attempt claims are operator-supplied. Requests differ by version. Review screenshots before opening this key.'},null,2));
console.log('Prepared blind pair. Review X/Y before opening unblind.json.');
