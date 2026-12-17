/** Layout metadata only, derived from an already validated composition tree.
 * Never reorder nodes, create controls, touch state, or inspect hidden facts.
 * CSS handles actual container width. Bound copy is treated conservatively so
 * editing a field or streaming a later block does not resize earlier columns.
 */
export interface LayoutNode {
  type: string;
  props?: Record<string, unknown>;
  bind?: Record<string, unknown>;
  children?: readonly LayoutNode[];
}
export interface LayoutProfile {
  lane: 'compact' | 'wide' | 'full';
  min: number;
  /** The largest non-full immediate child, not the largest subtree. */
  track: number;
  group: boolean;
  mixed: boolean;
  tracks: number;
  record: boolean;
  records: boolean;
  /** Explicit Grid span is an author decision; full reading lanes still win. */
  span?: number;
  spanned?: boolean;
}
const grouping = new Set(['Row','Grid','Flow','Column','Container','Card']);
const horizontal = new Set(['Row','Grid','Flow']);
const full = new Set(['Table','DataGrid','Chart','FChart','Scene','Carousel','Switcher','Levels','ScrollArea','Textarea','Slider','Radio','Checkbox','Segmented','List','Sequence','Quote','Stack','AspectRatio','Collapse','Disclosure','Popup','Overlay','Media']);
const fields = new Set(['Input','Select','Button']);
const copy = new Set(['Text','Caption','Label','Title','Emphasis']);
const safeText = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
function units(text: string): number {
  let n = 0;
  for (const c of text) { n += c.codePointAt(0)! <= 127 ? .58 : 1; if(n>80)break; }
  return n;
}
function contentSize(node: LayoutNode): number {
  const p = node.props ?? {};
  let size = fields.has(node.type) && !p.label ? units(safeText(p.name)) : 0;
  for (const key of ['text','label','caption','description','placeholder','note','alt','value','unit']) {
    // Values of live form fields do not drive layout. Copy bindings may grow.
    if (key==='value' && (fields.has(node.type)||full.has(node.type)||node.type==='Metric'||node.type==='Gauge'||node.type==='Progress')) continue;
    const value = safeText(p[key]);
    if (/\r|\n/.test(value) || Object.hasOwn(node.bind ?? {}, key)) return 81;
    size = Math.max(size, units(value));
  }
  return size;
}
export function compositionProfiles(root: LayoutNode): WeakMap<LayoutNode, LayoutProfile> {
  const profiles = new WeakMap<LayoutNode,LayoutProfile>();
  function visit(node: LayoutNode): LayoutProfile {
    const previous = profiles.get(node); if(previous)return previous;
    const children = node.children ?? [];
    const childProfiles = children.map(visit);
    const own = contentSize(node);
    const group = horizontal.has(node.type);
    const span = ['Container','Row','Column'].includes(node.type) && typeof node.props?.span==='number' && [1,2,3,4].includes(node.props.span) ? node.props.span : undefined;
    const record = ['Column','Container','Card'].includes(node.type) && children.length>=2 && children[0]?.type==='Title' && children.slice(1).some(c=>['Text','Caption','Quote','Media','Image','Inspect'].includes(c.type));
    const records = ['List','Sequence'].includes(node.type) && children.length>0 && childProfiles.every(c=>c.record) && node.props?.ordered!==true;
    let min=96; let lane:LayoutProfile['lane']='compact';
    const sizes=childProfiles.filter(c=>c.lane!=='full').map(c=>c.min);
    const track=Math.max(96,...sizes);
    const mixed=new Set(sizes).size>1;
    const tracks=Math.max(1,sizes.length);
    if(full.has(node.type) || (!grouping.has(node.type) && !fields.has(node.type) && !copy.has(node.type) && !['Image','Inspect','Metric','Value','Progress','Gauge','StatusBadge','Glyph','Icon','Mark','Motif','Swatch','Material','Spacer','Divider','Shape'].includes(node.type))) lane='full';
    else if(grouping.has(node.type)) {
      if(childProfiles.some(c=>c.lane==='full'))lane='full';
      else {
        // A nested row needs room for its siblings; a vertical record does not.
        const horizontalMin = childProfiles.reduce((sum,c)=>sum+c.min,0) + Math.max(0,children.length-1)*8;
        min=group && children.length>1 ? Math.max(track,Math.min(320,horizontalMin)) : track;
        if(record && !(span!==undefined && childProfiles.every(c=>c.lane==='compact')))min=Math.max(min,childProfiles.every(c=>c.lane==='compact')?144:200);
        if(group && horizontalMin>320 && children.length>1)lane='full';
        else lane=min>144?'wide':'compact';
      }
    } else if(copy.has(node.type)) {
      if(own>32 || (node.type==='Title' && node.props?.level===1))lane='full';
      else if(own>14){lane='wide';min=240;}
      else min=own>6?144:96;
    } else if(fields.has(node.type)) {
      if(own>24)lane='full';else {min=own>12?200:144;lane=own>12?'wide':'compact';}
    } else if(node.type==='Image'||node.type==='Inspect'||node.type==='Material') {
      if(own>32)lane='full';else {min=160;lane='wide';}
    } else if(own>32)lane='full';
    else if(own>14){min=200;lane='wide';}
    if(lane==='full')min=0;
    const spanned = node.type==='Grid' && childProfiles.some(c=>c.span!==undefined && c.lane!=='full');
    const profile:LayoutProfile={lane,min,track,group,mixed,tracks,record,records,span,spanned};
    profiles.set(node,profile);return profile;
  }
  visit(root);return profiles;
}
/** Same spacing source for rendering and mixed-track arithmetic. Explicit zero is intentional. */
export function layoutGap(type:string, value:unknown): number {
  return typeof value==='number' && Number.isInteger(value) && value>=0 && value<=4 ? value : type==='Column'?3:2;
}
/** No DOM reads or user data. Only presentation metadata crosses the renderer. */
export function gridChildBasis(node:LayoutNode, profile:LayoutProfile): string | undefined {
  if(node.type!=='Grid')return;
  if(profile.spanned){
    const columns=Math.max(1,Math.min(4,Math.trunc(Number(node.props?.columns)||1)));
    const gap=layoutGap(node.type,node.props?.gap);
    const g=gap===0?'0px':`var(--space-${gap},${gap*4}px)`;
    return `calc((100% + ${g}) / ${columns} * min(var(--adaptive-span,1),${columns}) - ${g})`;
  }
  if(!profile.mixed)return;
  const count=Math.max(1,Math.min(4,profile.tracks,Number(node.props?.columns)||1));
  const gap=layoutGap(node.type,node.props?.gap);
  return count===1?'100%':`calc((100% - ${count-1} * ${gap===0?'0px':`var(--space-${gap},${gap*4}px)`}) / ${count})`;
}
export function layoutAttributes(profile: LayoutProfile, childBasis?:string): Record<string, unknown> {
  return {'data-layout-lane':profile.lane,'data-layout-group':profile.group?'':undefined,
    'data-layout-mixed':profile.group&&profile.mixed?'':undefined,
    'data-layout-spanned':profile.spanned?'':undefined,
    'data-layout-record':profile.record?'':undefined,'data-layout-records':profile.records?'':undefined,
    style:{'--adaptive-min':`${profile.min}px`,'--adaptive-track':`${profile.track}px`,'--adaptive-count':String(profile.tracks),'--adaptive-span':String(profile.span??1),'--adaptive-child-basis':childBasis??'100%'}};
}

/** Only trusted presentation metadata, not arbitrary attrs/listeners, crosses a specialized root. */
export function layoutRootAttributes(attrs: Record<string, unknown>): Record<string, unknown> {
  const profile = attrs.layoutProfile as LayoutProfile | undefined;
  return profile ? layoutAttributes(profile, typeof attrs.layoutChildBasis === 'string' ? attrs.layoutChildBasis : undefined) : {};
}
