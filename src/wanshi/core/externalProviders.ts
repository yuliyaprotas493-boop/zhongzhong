// 外部能力预留（2026-12-08，绽令）：联网搜索、读链接先占位，不接真接口。
// 引擎可切换：DeepSeek 引擎 / 自研引擎。两个都没接好之前，工具不对主持开放；
// 选了哪个只记意向，接好后自动开放。亮暗主题不在这里（绽定只用米黄和白）。
// 注意：工具 handler 是同步回执（ToolHandler 不支持异步）；真接引擎时，
// 联网取数要走画图接口那种“先回执、异步再跑”的路子，到时再接，不在这里硬塞 fetch。
import { EXTERNAL_PROVIDERS_KEY } from '../text/storageKeys';

export type ExternalCapability = 'search' | 'readLink' | 'tts';
export type ExternalProviderId = 'none' | 'browser' | 'deepseek' | 'own';

export const EXTERNAL_PROVIDERS: ReadonlyArray<{ id: ExternalProviderId; label: string }> = [
  { id: 'none', label: '未接入' },
  { id: 'browser', label: '浏览器内置' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'own', label: '自研' },
];

/** 各能力可选引擎：浏览器内置只对朗读成立（speechSynthesis），搜索/读链没有这一家。
 *  默认一律 'none'——TTS 默认关，用户自己选了才开。 */
export function providersForCapability(capability: ExternalCapability): ReadonlyArray<{ id: ExternalProviderId; label: string }> {
  return capability === 'tts' ? EXTERNAL_PROVIDERS : EXTERNAL_PROVIDERS.filter(p => p.id !== 'browser');
}

export interface ExternalProviderChoice { search: ExternalProviderId; readLink: ExternalProviderId; tts: ExternalProviderId; }

export const DEFAULT_EXTERNAL_PROVIDERS: ExternalProviderChoice = { search: 'none', readLink: 'none', tts: 'none' };

export function externalProviderLabel(id: ExternalProviderId): string {
  return EXTERNAL_PROVIDERS.find((p) => p.id === id)?.label ?? '未接入';
}

function isProviderId(value: unknown, capability?: ExternalCapability): value is ExternalProviderId {
  if (value === 'browser') return capability === 'tts';
  return value === 'none' || value === 'deepseek' || value === 'own';
}

export function getExternalProviders(): ExternalProviderChoice {
  try {
    const raw = localStorage.getItem(EXTERNAL_PROVIDERS_KEY);
    if (!raw) return { ...DEFAULT_EXTERNAL_PROVIDERS };
    const parsed = JSON.parse(raw) as Partial<ExternalProviderChoice>;
    return {
      search: isProviderId(parsed.search) ? parsed.search : 'none',
      readLink: isProviderId(parsed.readLink) ? parsed.readLink : 'none',
      tts: isProviderId(parsed.tts, 'tts') ? parsed.tts : 'none',
    };
  } catch { return { ...DEFAULT_EXTERNAL_PROVIDERS }; }
}

export function setExternalProvider(capability: ExternalCapability, provider: ExternalProviderId): ExternalProviderChoice {
  const next = { ...getExternalProviders(), [capability]: provider };
  try { localStorage.setItem(EXTERNAL_PROVIDERS_KEY, JSON.stringify(next)); } catch { /* 存不上不拦切换 */ }
  return next;
}

/** 各家引擎的接线：是否配好、怎么跑。现在两家都没接，run 一律回未接入；接好一家就把它的 run 换成真调用。 */
const PROVIDER_WIRING: Readonly<Record<Exclude<ExternalProviderId, 'none' | 'browser'>, {
  isConfigured: () => boolean;
  search: (query: string) => string;
  readLink: (url: string) => string;
}>> = {
  deepseek: {
    isConfigured: () => false,
    search: () => '联网搜索未接入（当前：DeepSeek，未配置）。接好引擎后自动开放。',
    readLink: () => '读链接未接入（当前：DeepSeek，未配置）。接好引擎后自动开放。',
  },
  own: {
    isConfigured: () => false,
    search: () => '联网搜索未接入（当前：自研，未配置）。接好引擎后自动开放。',
    readLink: () => '读链接未接入（当前：自研，未配置）。接好引擎后自动开放。',
  },
};

/** 联网搜索是否已开放给主持：选了引擎且那家真的接好了。现在两家都没接，永远 false。 */
export function isSearchReady(): boolean {
  const choice = getExternalProviders();
  return choice.search !== 'none' && choice.search !== 'browser' && PROVIDER_WIRING[choice.search].isConfigured();
}

/** 读链接是否已开放给主持：同上。 */
export function isReadLinkReady(): boolean {
  const choice = getExternalProviders();
  return choice.readLink !== 'none' && choice.readLink !== 'browser' && PROVIDER_WIRING[choice.readLink].isConfigured();
}

/** 工具 handler 调的同步入口：没接好就明说未接入，不调网络、不花钱。 */
export function runWebSearch(query: string): string {
  const choice = getExternalProviders();
  if (choice.search === 'none' || choice.search === 'browser') return '联网搜索未接入。接好引擎后自动开放。';
  return PROVIDER_WIRING[choice.search].search(query);
}

/** 同上，读链接。 */
export function runReadLink(url: string): string {
  const choice = getExternalProviders();
  if (choice.readLink === 'none' || choice.readLink === 'browser') return '读链接未接入。接好引擎后自动开放。';
  return PROVIDER_WIRING[choice.readLink].readLink(url);
}
