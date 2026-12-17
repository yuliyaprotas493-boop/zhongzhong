// 171 4c：只读场景锚点。只返回明确记录且可信的地点/时段；没有就返回 ''（不猜、不编）。
// 真正的结构化场景快照（地点、时段、在场名单及离场/切场更新与来源）目前不存在，
// 另行设计显式快照、写入协议与存档迁移，不能假设现有接口已有这些字段。
// 此 helper 是共用只读口径，factAnchor 与 App.vue 抽屉共用；只读，不写存档。
import type { GameState } from '../types';
import { peekTujian } from './tujian';

export interface SceneAnchor {
  /** 当前地点：无可靠来源时 ''（不从卷宗册名正则猜，不编） */
  place: string;
  /** 一天中的时段：无可靠来源时 ''（gameTime.day 是经过天数，不是时辰，不换算成早晚） */
  time: string;
  /** 近期相关人物（不代表在场）：弱线索，仅供参考 */
  recentPeople: string[];
  /** REPORT-211：近期相关人物帽 6 之外未列人数（明说不静默截断） */
  recentPeopleOmitted: number;
}

/** 近期相关人物：最近一条已保存主持消息（含本轮）之前、非 void 且非 interrupted 的事件中取 entities，
    与已登记人物正名严格交集；没有则不列。只是弱线索——不能证明当前同场，也不能排除已离场者。 */
function recentRelatedPeople(st: GameState): { people: string[]; omitted: number } {
  const messages = st.messages ?? [];
  let lastAssistant = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant') { lastAssistant = i; break; }
  }
  if (lastAssistant < 0) return { people: [], omitted: 0 };
  const events = (st.eventLog?.events ?? [])
    .filter(e => (e.status || 'active') !== 'void' && !e.interrupted && (e.turn ?? 0) <= lastAssistant)
    .sort((a, b) => (b.turn - a.turn) || (b.at - a.at));
  const names = new Set<string>();
  for (const person of st.dash?.people ?? []) names.add(person.name);
  for (const entry of Object.values(peekTujian(st).entries ?? {})) {
    if (entry.kind === '人物') names.add(entry.name);
  }
  const seen = new Set<string>();
  for (const event of events) {
    for (const entity of event.entities ?? []) {
      if (names.has(entity)) seen.add(entity);
    }
    if (seen.size >= names.size) break;
  }
  const all = [...seen];
  return { people: all.slice(0, 6), omitted: Math.max(0, all.length - 6) };
}

export function readSceneAnchor(st: GameState): SceneAnchor {
  return {
    // 地点：存档里没有可靠来源（factAnchor 的“位置：未知”同理），不从卷宗册名正则猜。
    place: '',
    // 时段：gameTime.day 是经过天数（部分路径累加、口径不一），不是时辰，不换算成早晚。
    time: '',
    ...(() => { const r = recentRelatedPeople(st); return { recentPeople: r.people, recentPeopleOmitted: r.omitted }; })(),
  };
}
