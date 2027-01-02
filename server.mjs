// Optional private origin. In public mode an authenticating reverse proxy
// must strip client-supplied X-ZZ-Trusted-Proxy and inject the server-only secret
// after authenticating the user. Proxy proof is NOT per-user authentication or
// a spending budget. Loopback-only development retains the original behavior.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {Readable} from 'node:stream'
import {setTimeout as delay} from 'node:timers/promises'
import {pipeline} from 'node:stream/promises'
import {timingSafeEqual} from 'node:crypto'
const {MODEL_ENDPOINT,MODEL_KEY,MODEL_NAME,PORT='4173',PUBLIC_ORIGIN,TRUSTED_PROXY_SECRET,MODEL_PROXY_MAX_INFLIGHT='4'}=process.env
const origin=PUBLIC_ORIGIN||'http://127.0.0.1:'+PORT
const parsedOrigin=new URL(origin)
if(parsedOrigin.origin!==origin||!['http:','https:'].includes(parsedOrigin.protocol))throw Error('Invalid PUBLIC_ORIGIN')
const publicIngress=!['127.0.0.1','localhost','[::1]'].includes(parsedOrigin.hostname)
if(publicIngress&&(parsedOrigin.protocol!=='https:'||!TRUSTED_PROXY_SECRET||Buffer.byteLength(TRUSTED_PROXY_SECRET)<32))
 throw Error('Public ingress requires HTTPS and an authenticated reverse proxy with TRUSTED_PROXY_SECRET (at least 32 bytes)')
const maxInflight=Number(MODEL_PROXY_MAX_INFLIGHT)
if(!Number.isSafeInteger(maxInflight)||maxInflight<1||maxInflight>32)throw Error('Invalid MODEL_PROXY_MAX_INFLIGHT (1–32)')
function verifiedIngress(req){
 if(!publicIngress)return true
 const supplied=req.headers['x-zz-trusted-proxy']
 if(typeof supplied!=='string')return false
 const a=Buffer.from(supplied),b=Buffer.from(TRUSTED_PROXY_SECRET)
 return a.length===b.length&&timingSafeEqual(a,b)
}
if(!MODEL_KEY||!MODEL_NAME||!/^[\w./:-]{1,150}$/.test(MODEL_NAME)||!MODEL_ENDPOINT)throw Error('Set MODEL_ENDPOINT, MODEL_KEY, MODEL_NAME')
const upstream=new URL(MODEL_ENDPOINT)
if(upstream.protocol!=='https:'&&!(upstream.protocol==='http:'&&upstream.hostname==='127.0.0.1'))throw Error('Use HTTPS')
// Explicit allowlist. Each route has one fixed upstream and its own credentials.
const routes=new Map([['/api/chat/completions',{name:MODEL_NAME,url:upstream,key:MODEL_KEY,kind:'main'}]])
let seedMeta=''
for(const [kind,path] of Object.entries({helper:'chat/completions',image:'images/generations',audio:'audio/speech',video:'videos'})){
 const prefix='SEED_'+kind.toUpperCase()+'_'
 const [name,address,key]=['MODEL','ENDPOINT','KEY'].map(field=>process.env[prefix+field])
 if(!name&&!address&&!key)continue
 if(!name||!address||!key||!/^[\w./:-]{1,150}$/.test(name))throw Error('Incomplete '+prefix+' configuration')
 const url=new URL(address)
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&url.hostname==='127.0.0.1'))throw Error('Use HTTPS')
 routes.set('/api/seed/'+kind+'/'+path,{name,url,key,kind})
 seedMeta+='<meta name="zz-seed-'+kind+'" content="'+name+'">'
}
// Poll only a job created by this POST. Never forward credentials to a returned URL.
async function videoResult(response,route,signal){
 if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))return response
 const job=await response.json()
 if(!job.id || job.url || job.data || job.b64_json)return Response.json(job)
 if(!/^[a-zA-Z0-9_-]{1,160}$/.test(job.id))throw Error('Invalid video job')
 const read=suffix=>{
  const url=new URL(route.url)
  url.pathname=url.pathname.replace(/\/+$/,'')+'/'+job.id+suffix
  return fetch(url,{headers:{Authorization:'Bearer '+route.key},signal,redirect:'error'})
 }
 let status=job.status
 for(let check=0;check<45;check++){
  if(status==='completed')return read('/content')
  if(status!=='queued' && status!=='in_progress')throw Error('Unsuccessful video job')
  await delay(2500,undefined,{signal})
  const result=await read('')
  if(!result.ok)return result
  status=(await result.json()).status
 }
 throw Error('Video timeout')
}
const base=new URL('./dist/',import.meta.url)
const mime={html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',json:'application/json',mjs:'text/javascript',wasm:'application/wasm'}
const auditAssets=new Set([
 '/assets/r22/observer.mjs',
 '/assets/r22/worker-client.mjs',
 '/assets/r22/worker-endpoint.mjs',
 '/assets/r22/worker-server.mjs',
 '/assets/r22/compat.mjs',
 '/assets/r22/pkg/sgr_stream.js',
 '/assets/r22/pkg/sgr_stream_bg.wasm',
])
const pending=new Set()
createServer({requestTimeout:30000,headersTimeout:15000},async(req,res)=>{
 const stop=status=>{res.statusCode=status;res.end()}
 try{
  if(req.headers.host!==parsedOrigin.host||!verifiedIngress(req))return stop(403)
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  const path=req.url.split('?')[0]
  if(req.method==='GET'&&(auditAssets.has(path)||/^\/(?:index\.html|version\.json|assets\/[\w.-]+\.(?:css|js|wasm)|wasm\/[\w.-]+\.wasm)?$/.test(path))){
   const file=path==='/'?'index.html':path.slice(1)
   let data=await readFile(new URL(file,base))
   if(file==='index.html')data=data.toString().replace('<head>','<head><meta name="zz-model" content="'+MODEL_NAME+'">'+seedMeta)
   res.setHeader('Content-Type',mime[file.split('.').pop()])
   return res.end(data)
  }
  const route=routes.get(path)
  if(!route||req.method!=='POST')return stop(404)
  if(req.headers.origin!==origin||req.headers.authorization!=='Bearer same-origin')return stop(403)
  let size=0
  const chunks=[]
  for await(const c of req){if((size+=c.length)>4194304)return stop(413);chunks.push(c)}
  let body
  try{body=JSON.parse(Buffer.concat(chunks))}catch{return stop(400)}
  if(body?.model!==route.name)return stop(422)
  if(['main','helper'].includes(route.kind)&&!Array.isArray(body.messages))return stop(422)
  if(route.kind!=='main'){
   if(size>131072)return stop(413)
   if(route.kind==='helper'){
    if(body.messages.length!==2||body.messages.some((m,i)=>m?.role!==['system','user'][i]||typeof m.content!=='string'))return stop(422)
    body={model:route.name,messages:body.messages.map(({role,content})=>({role,content})),stream:false,max_tokens:1200}
   }else{
    const text=route.kind==='audio'?body.input:body.prompt
    if(typeof text!=='string'||!text.trim()||text.length>4096)return stop(422)
    body=route.kind==='audio'?{model:route.name,input:text,voice:'alloy',response_format:'mp3'}:
      route.kind==='image'?{model:route.name,prompt:text,size:'1024x1024',n:1}:
      {model:route.name,prompt:text,seconds:'4',size:'1280x720'}
   }
  }
  const payload=JSON.stringify(body)
  const token=path+payload
  if(pending.has(token))return stop(409)
  if(pending.size>=maxInflight){res.setHeader('Retry-After','1');return stop(429)}
  if(res.destroyed)return
  pending.add(token)
  try{
   const controller=new AbortController()
   res.on('close',()=>controller.abort())
   const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(route.kind==='main'?300000:145000)])
   let r=await fetch(route.url,{method:'POST',headers:{Authorization:'Bearer '+route.key,'Content-Type':'application/json'},body:payload,signal,redirect:'error'})
   if(route.kind==='video')r=await videoResult(r,route,signal)
   if(!r.ok||!r.body){await r.body?.cancel();return stop(r.status)}
   let type=r.headers.get('content-type')?.split(';')[0]
   if(type==='application/octet-stream' && ['audio','video'].includes(route.kind))type=route.kind==='audio'?'audio/mpeg':'video/mp4'
   res.setHeader('X-Content-Type-Options','nosniff')
   res.setHeader('Content-Type',body.stream?'text/event-stream':/^(audio\/(mpeg|wav|ogg)|video\/(mp4|webm))$/.test(type)?type:'application/json')
   await pipeline(Readable.fromWeb(r.body),res)
  }finally{pending.delete(token)}
 }catch{if(res.headersSent)res.destroy();else stop(502)}
}).listen(Number(PORT),'127.0.0.1')
