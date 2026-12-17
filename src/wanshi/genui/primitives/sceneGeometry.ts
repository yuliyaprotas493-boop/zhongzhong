// Pure bounded geometry for the existing Scene wire format. No raw SVG or DOM.
// The numeric output is a suitable parity boundary for egi-core Rust/WASM.
import { evalSceneExpr } from './sceneMath';
export const sceneCoord = (n: number | null): n is number => n !== null && n >= -200 && n <= 300;
const fmt = (n: number) => String(Math.round(n * 10000) / 10000);
export function splitSceneFields(text: string, separator: ',' | ':' | ' ' | '|' | ';'): string[] {
  const parts: string[] = []; let depth = 0; let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (!depth && (separator === ' ' ? /\s/.test(c) : c === separator)) {
      parts.push(text.slice(start, i).trim()); start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return separator === ' ' ? parts.filter(Boolean) : parts;
}
const arities = { M: 2, L: 2, Q: 4, C: 6, Z: 0 } as const;
// Commands use | separators, whitespace-separated scalar expressions. Only
// absolute M/L/Q/C/Z and finite numeric coordinates are emitted to the DOM.
export function scenePath(raw: string, vars: Record<string, number>): string | null {
  if (raw.length > 4000) return null;
  let commands = splitSceneFields(raw, '|');
  // 空格分隔的 SVG 式 path（强模型实测 M 70 70 L 90 70 … Z）：按命令字母切段，
  // 与 | 形同义。表达式内不含空格，命令字母只认大写 M/L/Q/C/Z。
  if (commands.length === 1) {
    const tokens = splitSceneFields(raw, ' ');
    commands = [];
    for (const token of tokens) {
      if (Object.hasOwn(arities, token)) commands.push(token);
      else if (commands.length) commands[commands.length - 1] += ` ${token}`;
      else return null;
    }
  }
  if (commands.length < 2 || commands.length > 64) return null;
  const out: string[] = []; let open = false; let drawn = false;
  for (const command of commands) {
    const [op, ...args] = splitSceneFields(command, ' ');
    if (!op || !Object.hasOwn(arities, op) || args.length !== arities[op as keyof typeof arities]) return null;
    if (op !== 'M' && !open) return null;
    if (op === 'M') open = true;
    else if (op === 'Z') open = false;
    else drawn = true;
    const values = args.map(a => evalSceneExpr(a, vars));
    if (!values.every(sceneCoord)) return null;
    out.push(op + values.map(fmt).join(' '));
  }
  return drawn ? out.join(' ') : null;
}
// Arrowheads are geometric segments rather than DOM-wide marker ids.
export function sceneArrow(v: number[]): string | null {
  if (v.length !== 4 && v.length !== 5) return null;
  const [x,y,ex,ey] = v as [number,number,number,number];
  const len = Math.hypot(ex-x,ey-y);
  if (!len || (v[4] !== undefined && v[4] <= 0)) return null;
  const head = Math.min(v[4] ?? 3, len*.45), ux=(ex-x)/len, uy=(ey-y)/len;
  const a=[ex-head*ux-head*.55*uy,ey-head*uy+head*.55*ux];
  const b=[ex-head*ux+head*.55*uy,ey-head*uy-head*.55*ux];
  return `M${fmt(x)} ${fmt(y)} L${fmt(ex)} ${fmt(ey)} M${a.map(fmt).join(' ')} L${fmt(ex)} ${fmt(ey)} L${b.map(fmt).join(' ')}`;
}
