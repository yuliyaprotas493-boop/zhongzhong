// 阶位入档（[境] 与 [报] 阶位行共用同一口径）：阶梯校验、合并语义、突破销账与事件。
// 普通模式 parser 与 v2 结算 settlement 都走这里，不另写一套阶位规则。
import { appendEvent, repeatOccurrenceDiscriminator } from './eventLog';
import { peekTujian } from './tujian';
import type { CultivationState, GameState } from '../types';

/** [境] 可识别标签段 */
const CUL_LABELS = ['境界', '寿元', '年岁', '年龄', '状态', '突破'] as const;

/** 境界阶梯兜底口径：worldLogicBook §一境界阶梯 + powerTable REALM_POWER 的顺序；
 * 不从 powerTable import（它反向 import 本文件，会循环）。
 * 回放幂等：流式与回放走同一入口、同一梯子判定，重放按同一原文收敛到同一终态。 */
const FALLBACK_REALM_LADDER = ['凡人', '炼气', '筑基', '结丹', '元婴', '化神', '炼虚', '合体', '大乘', '渡劫'];
const normRealm = (realm: string) => realm.trim() === '练气' ? '炼气' : realm.trim();
/** 沿梯子步数（新境下标 − 旧境下标）；任一不在任何已知梯子上时返回 undefined（fail open，不误伤自定义阶位）。 */
function realmStep(from: string, to: string, st: GameState): number | undefined {
  const f = normRealm(from), t = normRealm(to);
  const reg = peekTujian(st);
  for (const ladder of Object.values(reg.ladders ?? {})) {
    const names = [...ladder].sort((a, b) => a.rank - b.rank).map(g => normRealm(g.name));
    const fi = names.indexOf(f), ti = names.indexOf(t);
    if (fi >= 0 && ti >= 0) return ti - fi;
  }
  const fi = FALLBACK_REALM_LADDER.indexOf(f), ti = FALLBACK_REALM_LADDER.indexOf(t);
  if (fi < 0 || ti < 0) return undefined;
  return ti - fi;
}

/**
 * [境] 修行入档：首段（或「境界」标签段）为「境界·阶段」，其余按标签解析；
 * 合并语义——只更新本行写到的项，未写的项保持不变；解析失败安全跳过。
 * isReplay：回放重建（rebuildFeed）传 true——只恢复状态，不生成剧情事件（EVENT-03）。
 * 返回给状态条显示的摘要，无有效更新返回空串（不写状态）。
 */
export function applyCultivation(t: string, st: GameState, turn: number, isReplay = false): string {
  const segs = t.split('::').map(x => x.trim()).filter(Boolean);
  if (!segs.length) return '';
  const old = st.cultivation;
  const next: CultivationState = old ? { ...old } : { realm: '', updatedAtTurn: turn };
  let realmSeg: string | null = null;
  // EVENT-03：境界段来源是否可信——行首段、显式「境界」标签段、或「境界」标签段之后紧跟的值段
  //（如「[境] 境界::筑基·中期」按 :: 切分后值段在下一段）才可作突破事件依据。
  // EVENT-FIX-01：悬空的「境界」标签一旦被其他标签插队即作废（realmAwaitValue 复位），
  // 避免「[境] 境界::状态::闭关」把后续残段误判为可信境界值而落「境界突破：闭关」假事件。
  // 既有解析允许把无标签残段兜底成境界段，该行为保持不变（不修怪癖本体），但这类残段不生成剧情事件。
  let realmSegTrusted = false;
  let realmAwaitValue = false;
  let realmChanged = false;
  const parts: string[] = [];
  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si];
    const label = CUL_LABELS.find(l => seg.startsWith(l));
    if (!label) {
      if (realmSeg === null) { realmSeg = seg; realmSegTrusted = si === 0 || realmAwaitValue; }
      realmAwaitValue = false;
      continue;
    }
    const rest = seg.slice(label.length).replace(/^[：:\s]+/, '').trim();
    if (label === '境界') { if (rest) { realmSeg = rest; realmSegTrusted = true; } else realmAwaitValue = true; continue; }
    realmAwaitValue = false; // EVENT-FIX-01：非「境界」标签插队即宣告悬空的境界标签作废——其后残段不得再视为可信境界值
    if (label === '寿元') {
      if (!rest) continue;
      const m = rest.match(/^(\d+(?:\.\d+)?)/);
      const life = { ...(old?.lifespan || {}) };
      if (m) life.span = parseFloat(m[1]);
      const tail = m ? rest.slice(m[0].length).trim() : rest;
      if (tail) life.note = tail;
      next.lifespan = life;
      parts.push('寿元' + rest);
      continue;
    }
    if (label === '年岁' || label === '年龄') {
      const m = rest.match(/^(\d+(?:\.\d+)?)/);
      if (m) { next.ageYears = parseFloat(m[1]); parts.push('年岁' + m[1]); }
      continue;
    }
    if (label === '状态') { if (rest) { next.status = rest; parts.push(rest); } continue; }
    // 突破：空段不动作；「完成/无/销账」清空；其余为目标境界，可紧跟一段无标签文本作进度描述
    if (!rest) continue;
    if (/^(完成|无|销账)$/.test(rest)) { next.breakthrough = null; parts.push('突破销账'); continue; }
    next.breakthrough = { target: rest, note: '', turn };
    const nxt = segs[si + 1];
    if (nxt && !CUL_LABELS.some(l => nxt.startsWith(l))) { next.breakthrough.note = nxt; si++; }
    parts.push('突破' + rest);
  }
  // R4 阶梯校验（旧路 [境]）：只允许同境换阶或沿梯子相邻一境；跨大境界跳变（|Δ|≥2）拒绝，
  // 不写境界、不参与突破销账、不落突破事件。
  let realmRejected = false;
  if (realmSeg) {
    const i = realmSeg.indexOf('·');
    const newRealm = (i < 0 ? realmSeg : realmSeg.slice(0, i)).trim();
    const newTier = i < 0 ? '' : realmSeg.slice(i + 1).trim();
    if (old?.realm) {
      const step = realmStep(old.realm, newRealm, st);
      realmRejected = step !== undefined && Math.abs(step) >= 2;
    }
    if (!realmRejected) {
      next.realm = newRealm;
      next.realmTier = newTier;
      realmChanged = !!old && next.realm !== old.realm; // 大境界变化标记（首次报告是建档基线，不算突破）
      // 突破自动销账：新境界达到旧突破目标（忽略间隔符比较，兼容「炼气·四层」与目标「炼气四层」）
      if (next.breakthrough) {
        const norm = (x: string) => x.replace(/[·・\s]/g, '');
        const grade = norm(next.realm + (next.realmTier || ''));
        const tgt = norm(next.breakthrough.target);
        if (tgt && (tgt === grade || grade.startsWith(tgt))) next.breakthrough = null;
      }
    }
  }
  if (!old && !next.realm) return '';            // 无根基且无境界段：放弃，不造数据
  if (!realmSeg && !parts.length) return '';     // 全是空段：无有效更新
  if (realmRejected && !parts.length) return ''; // 只有被拒的境界段：什么都不写、不落事件
  next.updatedAtTurn = turn;
  st.cultivation = next;
  // EVENT-03 自动事件：大境界变化 → world 事件（importance=3 永久里程碑）。
  // 仅流式落笔且境界段可信时记录；回放重建会逐条重放历史 [境] 行并以旧行覆盖当前境界，守卫避免重放出方向错误的假事件。
  // 事件在状态写入成功之后生成，状态与事件不倒挂；事件失败不阻断不虚报（登记提示不含事件内容）。
  if (realmChanged && realmSegTrusted && !isReplay) {
    const summary = '境界突破：' + next.realm + (next.realmTier ? '·' + next.realmTier : '');
    // 同幕跌境再突破回同一境界是第二次真实发生：repeat 区分符异键落新条，不被首条合并吞掉。
    const occurrence = repeatOccurrenceDiscriminator(st, turn, 'world', summary, 'cultivation');
    appendEvent(st, {
      kind: 'world',
      summary,
      importance: 3,
      source: 'auto',
      turn,
      ...(occurrence ? { occurrence } : {}),
    });
  }
  if (realmSeg && !realmRejected) parts.unshift(next.realm + (next.realmTier ? '·' + next.realmTier : ''));
  return parts.join(' · ');
}

