export interface PackedStageAsset{shape:{length:number,rigNames:string[],lutSize:number};mesh:string;look:string}
export interface StageAsset{buffer:ArrayBuffer;lutBytes:Uint8Array;meta:PackedStageAsset['shape']}
export interface RainStage{
  inspect():boolean;reset():void;zoom(step:number):void;setAmbientMotion(enabled:boolean):void;dispose():void;
  probe():{frames:number;draws:number;pixelArea:number;clock:number;reduced:boolean;canvas:number[];view:Record<string,number>};
}
export function decodeStageAsset(packed:PackedStageAsset,signal?:AbortSignal):Promise<StageAsset>
export function supportsRainView(canvas:HTMLCanvasElement):boolean
export function mountRain(canvas:HTMLCanvasElement,asset:StageAsset,options?:{onReady?:()=>void;onTap?:()=>void;onError?:(e:unknown)=>void;onViewChange?:(moved:boolean)=>void;ambientMotion?:boolean}):RainStage