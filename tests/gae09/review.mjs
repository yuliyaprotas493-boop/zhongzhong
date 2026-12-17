// Offline receipt: save the UNEDITED first output for every run, no retries or cherry-picking.
// Usage: node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/gae09/review.mjs /path/to/raw.txt life xianxia
import {readFileSync} from 'node:fs';
import {audit} from './audit.mjs';
const [file,phase='life',genre='xianxia']=process.argv.slice(2);
if(!file||!['life','character'].includes(phase))throw Error('usage: review.mjs RAW_FILE [life|character] [genre]');
console.log(JSON.stringify(audit(readFileSync(file,'utf8'),phase,genre),null,2));
