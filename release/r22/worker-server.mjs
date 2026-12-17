// Real dedicated Worker. No fake bridge or synchronous main-thread fallback.
import {installEndpoint} from './worker-endpoint.mjs';
installEndpoint(self,async(epoch,fields,values)=>{
 const {default:init,Bridge}=await import('./pkg/sgr_stream.js');await init();return new Bridge(epoch,fields,values);
});
