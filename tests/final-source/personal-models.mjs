// Offline production storage/route policy. No requests or real credentials.
import assert from 'node:assert/strict';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI } from '../../src/wanshi/text/defaultCfg.ts';
const mem=new Map();
globalThis.localStorage={get length(){return mem.size;},key:i=>[...mem.keys()][i]??null,getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {loadApis,getApis,activeApi,isApiConfigured,isPresetApiProfile,isPresetApiProfileId,presetOwnModelId,presetProfileForModel,resolveRequestModel,fallbackPresetProfile,saveApiProfile}=await import('../../src/wanshi/core/storage.ts');
assert.equal(DEFAULT_CFG.key,'');assert.equal(DEFAULT_CFG_GEMINI.key,'');
loadApis(DEFAULT_CFG,DEFAULT_CFG_GEMINI);
assert.ok(!isApiConfigured(activeApi()));
assert.ok(getApis().items.every(p=>!p.key));
const fixture=[{id:'api-default',name:'预置接口',url:'https://personal.invalid/v1',key:'fixture-user-key',model:'chosen',thinking:'high',enabled:true,models:[{id:'chosen',enabled:true,contextWindow:64000,reasoning:false},{id:'other',enabled:true}]},{id:'api-default-gemini',name:'个人备用',url:'https://personal-two.invalid/v1',key:'fixture-other-key',model:DEFAULT_CFG.model,thinking:'medium',enabled:true,models:[{id:DEFAULT_CFG.model,enabled:true}]}];
mem.set('wanshi.apis.v1',JSON.stringify({activeId:'api-default',items:fixture}));
// Include legacy accounts that do not have the one-time thinking marker.
for(const k of [...mem.keys()])if(k!=='wanshi.apis.v1')mem.delete(k);
loadApis(DEFAULT_CFG,DEFAULT_CFG_GEMINI);
for(const f of fixture){const p=getApis().items.find(x=>x.id===f.id);assert.ok(p);for(const k of ['id','name','url','key','model','thinking'])assert.equal(p[k],f[k],k);assert.ok(!isPresetApiProfile(p));assert.ok(!isPresetApiProfileId(f.id));assert.equal(presetOwnModelId(f.id),undefined);assert.equal(resolveRequestModel(p),f.model);assert.ok(isApiConfigured(p));}
assert.equal(activeApi().id,'api-default');assert.equal(presetProfileForModel(DEFAULT_CFG.model),undefined);assert.equal(fallbackPresetProfile('api-default'),undefined);
const changed=saveApiProfile({...activeApi(),model:'other'},'api-default');assert.ok(changed.persisted);assert.equal(resolveRequestModel(activeApi()),'other');
loadApis(DEFAULT_CFG,DEFAULT_CFG_GEMINI);assert.equal(resolveRequestModel(activeApi()),'other');assert.equal(activeApi().key,'fixture-user-key');assert.equal(activeApi().models[0].contextWindow,64000);assert.equal(activeApi().models[0].reasoning,false);
console.log('PASS: blank defaults, legacy IDs, saved keys/models/capabilities/thinking, no automatic preset redirect, selection and reload');
