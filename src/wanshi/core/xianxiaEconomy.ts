import type { GameState, LedgerEntry } from '../types';
import { isXianxia } from '../text/genreMeta';

export type PowerAuthority = 'above' | 'self' | 'direct' | 'restricted';

export interface PowerNode {
  id: string;
  label: string;
  role: string;
  authority: PowerAuthority;
  parentId?: string;
}

export interface PowerMapData {
  orgLabel: string;
  allowance?: string;
  directScope: string;
  restrictedScope: string;
  nodes: PowerNode[];
}

/** 仙侠统一硬汇率（与 storyBook 设定特化区 100下=1中、100中=1上 严格一致） */
export const XIANXIA_EXCHANGE_SUMMARY = '1上品灵石 = 100中品灵石 = 10000下品灵石；凡俗参考折算 1下品灵石 ≈ 10两碎银 ≈ 10000铜钱';

export type XianxiaUnit = 'upper' | 'mid' | 'lower' | 'silver' | 'copper';

const TO_COPPER: Readonly<Record<XianxiaUnit, number>> = {
  upper: 100_000_000,
  mid: 1_000_000,
  lower: 10_000,
  silver: 1_000,
  copper: 1,
};

export function convertXianxiaCurrency(amount: number, from: XianxiaUnit) {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  const copper = safe * TO_COPPER[from];
  return {
    upper: copper / TO_COPPER.upper,
    mid: copper / TO_COPPER.mid,
    lower: copper / TO_COPPER.lower,
    silver: copper / TO_COPPER.silver,
    copper,
  };
}

interface EconomyPreset {
  starting: { currency: string; amount: number; desc: string }[];
  power: PowerMapData;
}

const IDENTITY_ECONOMY_PRESETS: Readonly<Record<string, EconomyPreset>> = {
  宗门嫡传: {
    starting: [
      { currency: '下品灵石', amount: 30, desc: '入门嫡传月例与启程灵石' },
      { currency: '碎银', amount: 20, desc: '山下行走零用碎银' },
    ],
    power: {
      orgLabel: '宗门·内门嫡传',
      allowance: '每月 10 下品灵石 + 基础丹药配额',
      directScope: '个人洞府用度、同门日常差遣、外门低阶弟子跑腿',
      restrictedScope: '动用宗门公账、调阅核心传承、调动执事或护山力量须经师尊／执事堂批准',
      nodes: [
        { id: 'sect', label: '师尊 / 峰主', role: '掌传承与生杀', authority: 'above' },
        { id: 'steward', label: '执事堂', role: '掌月例与功勋账', authority: 'restricted', parentId: 'sect' },
        { id: 'self', label: '你（嫡传）', role: '享嫡传名分', authority: 'self', parentId: 'sect' },
        { id: 'servant', label: '外门杂役', role: '可差遣跑腿', authority: 'direct', parentId: 'self' },
      ],
    },
  },
  世家旁系: {
    starting: [
      { currency: '下品灵石', amount: 20, desc: '族中按季拨发的旁系修炼资费' },
      { currency: '碎银', amount: 80, desc: '随身例银与打点银钱' },
    ],
    power: {
      orgLabel: '世家·旁系支脉',
      allowance: '每月 5 下品灵石 + 15 两例银',
      directScope: '个人院落仆从、日常采买、私下查访与小额支出',
      restrictedScope: '总账、家主大印、商号货单与家族护卫调令由长老／总管把持，越权须借名义或拿到把柄',
      nodes: [
        { id: 'elder', label: '族老 / 家主', role: '掌总印与大局', authority: 'above' },
        { id: 'ledger', label: '管账叔公', role: '掌总账与产业', authority: 'restricted', parentId: 'elder' },
        { id: 'guard', label: '大总管', role: '带护院与规矩', authority: 'restricted', parentId: 'elder' },
        { id: 'self', label: '你（旁系）', role: '有名无总印', authority: 'self', parentId: 'elder' },
        { id: 'aide', label: '贴身随从', role: '可直接差遣', authority: 'direct', parentId: 'self' },
      ],
    },
  },
  散修: {
    starting: [
      { currency: '下品灵石', amount: 8, desc: '攒下的保命灵石' },
      { currency: '碎银', amount: 15, desc: '凡俗落脚碎银' },
    ],
    power: {
      orgLabel: '散修·无靠山',
      allowance: '无固定月例，全靠自己挣',
      directScope: '自身财物、去留与交易决断',
      restrictedScope: '坊市禁制、大城拍卖席位、筑基丹配额均受宗门与商盟规矩压制',
      nodes: [
        { id: 'market', label: '坊市 / 商盟', role: '定规矩与物价', authority: 'above' },
        { id: 'self', label: '你（散修）', role: '独行无依', authority: 'self', parentId: 'market' },
      ],
    },
  },
  凡俗入道: {
    starting: [
      { currency: '碎银', amount: 5, desc: '家里攒下或谋生所得的碎银' },
    ],
    power: {
      orgLabel: '凡俗·初窥门径',
      allowance: '无月例，须靠手艺或差事糊口',
      directScope: '自身去留与手里这点碎银',
      restrictedScope: '尚无修仙门路、无灵石来源、无护身靠山',
      nodes: [
        { id: 'local', label: '地方权势', role: '管凡俗生计', authority: 'above' },
        { id: 'self', label: '你（凡俗）', role: '白身起步', authority: 'self', parentId: 'local' },
      ],
    },
  },
};

export function presetForIdentity(identity: string | undefined): EconomyPreset {
  if (identity && Object.hasOwn(IDENTITY_ECONOMY_PRESETS, identity)) {
    return IDENTITY_ECONOMY_PRESETS[identity];
  }
  return IDENTITY_ECONOMY_PRESETS['散修'];
}

/** 创角切入人生轮时幂等初始化真实起步家当与权力树（仅仙侠且账目/权力树为空时写入） */
export function seedXianxiaEconomy(st: GameState): void {
  if (!isXianxia(st.genre)) return;
  const preset = presetForIdentity(st.identityDraw);
  if (!st.powerMap) {
    st.powerMap = {
      ...preset.power,
      nodes: preset.power.nodes.map(n => ({ ...n })),
    };
  }
  const hasEntries = (st.ledger?.entries?.length ?? 0) > 0;
  if (!hasEntries) {
    const entries: LedgerEntry[] = preset.starting.map((item, i) => ({
      id: `L0:seed:${i}`,
      turn: 0,
      at: Date.now() + i,
      kind: 'income',
      amount: item.amount,
      currency: item.currency,
      desc: item.desc,
      raw: `收 ${item.amount}${item.currency} ${item.desc}`,
    }));
    st.ledger = {
      entries,
      pending: st.ledger?.pending ?? [],
    };
  }
}

/** 给 buildFactAnchor 使用：每轮独立锚定汇率铁律与权力下放边界，绝不截断 */
export function buildPowerEconomyAnchor(st: GameState): string[] {
  if (!isXianxia(st.genre)) return [];
  const lines: string[] = [
    `汇率基准：${XIANXIA_EXCHANGE_SUMMARY}（交易报价与兑换须按此口径，不得乱改比例）`,
  ];
  const pm = st.powerMap;
  if (pm) {
    const allow = pm.allowance ? `｜月例：${pm.allowance}` : '';
    lines.push(
      `权力与下放（${pm.orgLabel}${allow}）：可直调=${pm.directScope}；受限／须请示=${pm.restrictedScope}（涉及调人、动公账、扣货时严守此边界，不许越权无条件听命）`,
    );
  }
  return lines;
}
