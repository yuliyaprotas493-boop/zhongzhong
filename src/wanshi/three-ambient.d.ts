// Ambient fallback for legacy stoneScene.ts when `three` is not installed in dependencies.
declare module 'three' {
  export class Color { constructor(...args: any[]); [k: string]: any; }
  export class DirectionalLight { constructor(...args: any[]); [k: string]: any; }
  export class Group { constructor(...args: any[]); [k: string]: any; }
  export class HemisphereLight { constructor(...args: any[]); [k: string]: any; }
  export class LatheGeometry { constructor(...args: any[]); [k: string]: any; }
  export const MathUtils: any;
  export class Mesh { constructor(...args: any[]); [k: string]: any; }
  export class MeshStandardMaterial { constructor(...args: any[]); [k: string]: any; }
  export class PerspectiveCamera { constructor(...args: any[]); [k: string]: any; }
  export class Scene { constructor(...args: any[]); [k: string]: any; }
  export class ShaderMaterial { constructor(...args: any[]); [k: string]: any; }
  export class SphereGeometry { constructor(...args: any[]); [k: string]: any; }
  export const SRGBColorSpace: any;
  export class TextureLoader { load(url: string, onLoad?: (texture: any) => void, ...args: any[]): any; [k: string]: any; }
  export class Vector2 { constructor(...args: any[]); [k: string]: any; }
  export class Vector3 { constructor(...args: any[]); [k: string]: any; }
  export class WebGLRenderer { constructor(...args: any[]); [k: string]: any; }
}
