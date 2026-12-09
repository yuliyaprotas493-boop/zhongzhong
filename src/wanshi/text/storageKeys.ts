// 从 v59 单文件提取：本地存储键名
export const KEY={settings:'wanshi.settings.v1',save:'wanshi.save.v1',saves:'wanshi.saves.v1',worlds:'wanshi.worlds.v1',apis:'wanshi.apis.v1',theme:'wanshi.theme.v1',background:'wanshi.background.v1',budget:'wanshi.budget.v1',presetThinkingLow:'wanshi.preset-thinking-low.v1'}
export const READER_KEY = { readerPreferences: 'wanshi.reader.preferences.v1', readerPosition: 'wanshi.reader.position.v1' };
export const SOUND_KEY = 'wanshi.sound.v1';
export const REGISTRATION_NOTICES_KEY = 'wanshi.registration-notices.v1';
export const DIRECTOR_LOG_KEY = 'wanshi.director-log.v1';
export const DIRECTOR_AUDIT_MODE_KEY = 'wanshi.director-audit-mode.v1';
export const KERNEL_LOG_KEY = 'wanshi.kernel-log.v1';
// v1.3.95 第 15 项：被挂起的轮（整轮挂起 + 同 ID 恢复），不进游戏存档。
export const SUSPENDED_TURN_KEY = 'wanshi.suspended-turn.v1';
// v1.3.96：挂起轮次自动恢复的开关（默认开，存 '0' = 关），放设置「功能试用」页。
export const SUSPEND_RESUME_KEY = 'wanshi.suspend-resume.v1';
export const MINIMAL_MODE_KEY = 'wanshi.minimal-mode.v1';
// 078b-3 E13：v2 结算实验开关（默认关，存 '1' = 开），放设置「功能试用」页。
export const SETTLEMENT_EXPERIMENT_KEY = 'wanshi.settlement-experiment.v1';

export const COMPACTION_THRESHOLD_KEY = 'wanshi.compaction-threshold.v1';
// 外部能力预留（2026-12-08，绽令）：联网搜索、读链接的引擎选择（未接入 / DeepSeek / 自研）。
export const EXTERNAL_PROVIDERS_KEY = 'wanshi.external-providers.v1';

export const TTS_KEY = 'wanshi.tts.key.v1';
export const TTS_VOICE_KEY = 'wanshi.tts.voice.v1';
