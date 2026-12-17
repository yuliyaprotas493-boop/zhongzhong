import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
const env={...process.env,MODEL_NAME:'test',MODEL_ENDPOINT:'http://127.0.0.1:4198',MODEL_KEY:'synthetic-not-real'}
for(const key of ['PUBLIC_ORIGIN','TRUSTED_PROXY_SECRET','MODEL_PROXY_MAX_INFLIGHT'])delete env[key]
for(const [name,extra,expected] of [
 ['public_without_proof',{PUBLIC_ORIGIN:'https://example.invalid'},'Public ingress requires'],
 ['invalid_inflight',{MODEL_PROXY_MAX_INFLIGHT:'0'},'Invalid MODEL_PROXY_MAX_INFLIGHT'],
 ['public_http',{PUBLIC_ORIGIN:'http://example.invalid',TRUSTED_PROXY_SECRET:'x'.repeat(32)},'Public ingress requires']
]){
 const r=spawnSync(process.execPath,['server.mjs'],{env:{...env,...extra},encoding:'utf8',timeout:5000})
 assert.notEqual(r.status,0)
 assert.match(r.stderr,new RegExp(expected))
 console.log(name,'PASS')
}
