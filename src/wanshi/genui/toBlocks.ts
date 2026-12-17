// GenUI 内核 · 规格 → 《种种》块
// 只把“表现层规格”翻译成现有块渲染器认识的 GameBlock；不写任何游戏状态。
// 回放幂等：同一棵规格树每次翻译出同一组块（id 只影响界面 key，不影响语义）；
// 流式与回放走同一翻译入口，重放不产生额外结算。
import type { GameBlock } from '../types';
import type { GenuiNode, GenuiSpec } from './types';
import { evaluateWhen, type ConditionState } from './conditions';
import { splitOption } from './guard';

// 内核块 id 从高位起编号：同一组里可能既有旧解析器的块（从 1 起）、又有围栏里的块，
// 两套计数器不能撞 key。1.1e9 远高于真实回合可能产生的块数。
let blockSeq = 1_100_000_000;
const nextId = () => ++blockSeq;
/** 冷回放重建前归零（与旧解析器同口径）：重建两次块 id 逐个相同。 */
export function resetGenuiBlockSeq(): void { blockSeq = 1_100_000_000; }

export interface ToBlocksOptions {
  /** 当前交互值（条件显示用）；缺省时所有节点可见。 */
  conditions?: ConditionState;
}

function visible(node: GenuiNode, options: ToBlocksOptions): boolean {
  if (node.when === undefined || options.conditions === undefined) return true;
  return evaluateWhen(node.when, options.conditions);
}

/** 规格 → 块列表。坏节点已在 guard 里剪掉，这里只做形状映射。 */
export function genuiSpecToBlocks(spec: GenuiSpec, options: ToBlocksOptions = {}): GameBlock[] {
  const blocks: GameBlock[] = [];
  for (const node of spec.items) {
    if (!visible(node, options)) continue;
    switch (node.type) {
      case 'chapter': {
        const title = (node.title || '').trim();
        if (title) blocks.push({ id: nextId(), type: 'chapter', title });
        break;
      }
      case 'text': {
        const text = (node.content || '').trim();
        if (text) blocks.push({ id: nextId(), type: 'prose', text });
        break;
      }
      case 'choices': {
        const items = (node.items || []).map(item => {
          const holder = typeof item === 'string' ? { title: item } : item;
          const split = splitOption(String(holder.title || '').trim());
          return {
            title: split.label,
            detail: String(holder.detail || '').trim() || split.detail,
            tone: holder.tone || 'warm',
            opens: holder.opens === true,
          };
        }).filter(item => item.title);
        if (items.length) {
          blocks.push({ id: nextId(), type: 'choices', items, done: false, picked: [], freeText: '', sent: null });
        }
        break;
      }
      case 'form': {
        const title = (node.title || '').trim();
        const kind = node.kind || 'inputline';
        if (!title) break;
        if (kind === 'schoice' || kind === 'dropdown' || kind === 'mchoice') {
          const options = (node.options || []).map(option => {
            const split = splitOption(option);
            return split.detail ? `${split.label} :: ${split.detail}` : split.label;
          }).filter(Boolean);
          if (!options.length) break;
          blocks.push({ id: nextId(), type: 'form', kind, title, payload: { title, options } });
        } else if (kind === 'inputline') {
          blocks.push({ id: nextId(), type: 'form', kind, title, payload: { title, ph: node.placeholder || '' } });
        } else if (kind === 'sliderpick') {
          blocks.push({
            id: nextId(), type: 'form', kind, title,
            payload: {
              title,
              min: node.min ?? 0,
              max: node.max ?? 100,
              step: node.step ?? 1,
              val: node.value ?? node.min ?? 0,
            },
          });
        } else if (kind === 'actionbtn') {
          blocks.push({ id: nextId(), type: 'form', kind, title, payload: { label: title, send: title } });
        } else if (kind === 'finalize') {
          blocks.push({ id: nextId(), type: 'form', kind, title, payload: { label: title } });
        }
        break;
      }
      case 'submit': {
        blocks.push({ id: nextId(), type: 'form', kind: 'finalize', title: node.label || '提交', payload: { label: node.label || '提交' } });
        break;
      }
      case 'ledger': {
        const rows = (node.rows || []).filter(Boolean);
        if (rows.length) blocks.push({ id: nextId(), type: 'ledger', rows, open: false, mixed: true });
        break;
      }
      case 'dtable': {
        const rows = (node.rows || []).filter(row => Array.isArray(row)).map(row => row.map(cell => String(cell ?? '')));
        if (rows.length) blocks.push({ id: nextId(), type: 'dtable', head: node.head || [], rows });
        break;
      }
      case 'card': {
        const name = (node.name || '').trim();
        if (name) blocks.push({ id: nextId(), type: 'card', name });
        break;
      }
      case 'gallery': {
        const names = (node.names || []).filter(Boolean);
        if (names.length) blocks.push({ id: nextId(), type: 'gallery', names });
        break;
      }
      default:
        break;
    }
  }
  return blocks;
}
