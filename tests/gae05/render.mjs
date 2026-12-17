import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {tideGate} from './fixture.mjs';
const base=resolve(process.argv[2]);const load=p=>import(pathToFileURL(base+'/src/wanshi/genui/'+p).href);
const {render}=await load('primitives/shared.ts');const {renderScene}=await load('primitives/sceneView.ts');const policy=await load('art-policy/compositionLayout.ts');
const doc=tideGate(process.argv[3]!=='expanded');
const profiles=policy.compositionProfiles(doc.root);
function draw(n,basis){const profile=profiles.get(n),attrs=policy.layoutAttributes(profile,basis);const v=n.type==='Scene'?renderScene(n.props,{resourcePrefix:'gae05',onFit:()=>{},onResetCamera:()=>{}}):render(n.type,n.props??{},(n.children??[]).map(c=>draw(c,policy.gridChildBasis(n,profile))));return {...v,props:{...v.props,...attrs,style:{...v.props?.style,...attrs.style}}};}
console.log(JSON.stringify(draw(doc.root)));
