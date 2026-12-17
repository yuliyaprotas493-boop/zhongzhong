// Local build provenance, not a signature or a security boundary against a
// malicious developer. Bind the tested binary to the exact source/test tree.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
export const buildLockPath = 'crates/egi-core/.build-proof-lock';
export const generatedPath = 'src/wanshi/core/rust/generated.ts';
export const unbuilt = "// Unbuilt or failed Rust build; app must not start.\nexport const EGI_WASM_BASE64 = '';\n";
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function sourceDigest(root = process.cwd()) {
  const entries = ['package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','standalone.py','server.mjs','crates/egi-core/Cargo.toml','crates/egi-core/Cargo.lock'];
  function walk(dir) {
    for (const item of readdirSync(resolve(root,dir),{withFileTypes:true})) {
      const p = `${dir}/${item.name}`;
      // Browser gates can generate local Python bytecode. It is not source.
      if (item.isDirectory() && item.name === '__pycache__' || item.isFile() && /\.py[co]$/.test(item.name)) continue;
      if (p === generatedPath || p === generatedPath+'.tmp') continue;
      if (item.isSymbolicLink()) throw Error(`Unexpected symlink in Rust proof inputs: ${p}`);
      if (item.isDirectory()) walk(p);
      else if (item.isFile()) entries.push(p);
    }
  }
  for (const dir of ['crates/egi-core/src','src','tests','scripts','release']) walk(dir);
  if (existsSync(resolve(root,'.github/workflows'))) walk('.github/workflows');
  const h=createHash('sha256');
  for(const p of entries.sort()) {
    const bytes=readFileSync(resolve(root,p));
    h.update(JSON.stringify([p,bytes.length])); h.update('\n');h.update(bytes);
  }
  return h.digest('hex');
}
export function verifiedModule(binary, digest) {
  if(!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid source digest');
  return `// Verified Rust build; source ${digest}; binary ${sha256(binary)}\nexport const EGI_WASM_BASE64 = '${Buffer.from(binary).toString('base64')}';\n`;
}
export function verifiedBinary(root=process.cwd()) {
  if(existsSync(resolve(root,buildLockPath)))throw Error('EGI Rust verification in progress or interrupted');
  const text=readFileSync(resolve(root,generatedPath),'utf8');
  const match=/^\/\/ Verified Rust build; source ([a-f0-9]{64}); binary ([a-f0-9]{64})\nexport const EGI_WASM_BASE64 = '([A-Za-z0-9+/=]+)';\n$/.exec(text);
  if(!match)throw Error('EGI Rust has no verified build; run npm run build:rust');
  const bytes=Buffer.from(match[3],'base64');
  if(bytes.toString('base64')!==match[3] || sha256(bytes)!==match[2] || !WebAssembly.validate(bytes))throw Error('EGI Rust binary proof mismatch');
  if(sourceDigest(root)!==match[1])throw Error('EGI Rust proof is stale; rebuild and rerun differential gates');
  return bytes;
}
// Only the isolated build gate uses this candidate path. The application
// never reads this environment variable and only sees a verified module.
export function testBinary() {
  const candidate=process.env.EGI_RUST_CANDIDATE;
  return candidate ? readFileSync(candidate) : verifiedBinary();
}
