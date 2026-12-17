// Adapter capability negotiation. Unknown additive bits ignored; version exact.
// Missing profile is never silently accepted. Legacy adapter requires explicit opt-in.
export const FEATURES=Object.freeze({stream:1,boolState:2,rich:4,history:8});
export const PROFILE=Object.freeze({major:1,minor:0,features:15});
export function negotiate(peer,required=7){
 if(!Number.isInteger(required)||required<0||required>15)throw Error('unknown required feature');
 if(!peer||peer.major!==PROFILE.major||peer.minor!==PROFILE.minor)throw Error('incompatible profile version');
 if(!Number.isSafeInteger(peer.features)||peer.features<0||peer.features>0xffffffff)throw Error('invalid features');
 const common=peer.features&PROFILE.features;
 if((common&required)!==required)throw Error('missing required capability');
 return common;
}
