// Isolated native IndexedDB lab. Transpiles real TS only, never supplies Vue
// stubs, never hosts a product UI, never serves player data.
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require(process.env.TYPESCRIPT_MODULE || 'typescript');
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../src');
const cache=new Map();
async function locate(path){
 for(const f of [path,path+'.ts',path+'/index.ts']){
  if(!f.startsWith(root+sep))continue;
  try{if((await stat(f)).isFile()&&f.endsWith('.ts'))return f}catch{}
 }
 throw Error('Not a source TS module');
}
createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method!=='GET'||!url.pathname.startsWith('/src/')){res.writeHead(404).end();return;}
  const f=await locate(resolve(root,decodeURIComponent(url.pathname.slice(5))));
  let js=cache.get(f);
  if(js===undefined){
   const out=ts.transpileModule(await readFile(f,'utf8'),{fileName:f,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
   if(out.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error))throw Error('TS transpilation failed');
   js=out.outputText;cache.set(f,js);
  }
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}).end(js);
 }catch(e){res.writeHead(404).end(String(e));}
}).listen(Number(process.env.LAB_PORT||4192),'127.0.0.1',()=>console.log('Native TS lab ready'));
