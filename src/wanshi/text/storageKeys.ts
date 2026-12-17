// 从 v59 单文件提取：本地存储键名
export const KEY={settings:'wanshi.settings.v1',save:'wanshi.save.v1',saves:'wanshi.saves.v1',worlds:'wanshi.worlds.v1',apis:'wanshi.apis.v1',theme:'wanshi.theme.v1',background:'wanshi.background.v1',budget:'wanshi.budget.v1',presetThinkingLow:'wanshi.preset-thinking-low.v1'}
export const READER_KEY = { readerPreferences: 'wanshi.reader.preferences.v1', readerPosition: 'wanshi.reader.position.v1' };
export const SOUND_KEY = 'wanshi.sound.v1';
// 自动生图开关（默认关，存 '1' = 开）：关时执行层不发任何生图请求。
export const AUTO_IMAGE_KEY = 'wanshi.auto-image.v1';
export const REGISTRATION_NOTICES_KEY = 'wanshi.registration-notices.v1';
export const DIRECTOR_LOG_KEY = 'wanshi.director-log.v1';
export const DIRECTOR_AUDIT_MODE_KEY = 'wanshi.director-audit-mode.v1';
export const KERNEL_LOG_KEY = 'wanshi.kernel-log.v1';
// v1.3.95 第 15 项：被挂起的轮（整轮挂起 + 同 ID 恢复），不进游戏存档。
export const SUSPENDED_TURN_KEY = 'wanshi.suspended-turn.v1'; // legacy, read only
// Keep the new consent-required intent out of reach of the old auto-POST code.
export const BACKGROUND_TURN_KEY = 'wanshi.background-turn.v1'; // sessionStorage 提示位，不含输入
export const PENDING_RETRY_KEY = 'wanshi.pending-retry.v1';
// v1.3.96：挂起轮次自动恢复的开关（默认开，存 '0' = 关），放设置「功能试用」页。
export const SUSPEND_RESUME_KEY = 'wanshi.suspend-resume.v1';
export const MINIMAL_MODE_KEY = 'wanshi.minimal-mode.v1';
// D1：已确认不支持工具调用的接口+模型（带时间戳，7 天过期），免得每轮重复探针。
// 旧键只读迁移：新实测能力档案（工具/思考字段/用量回传）写 MEASURED_CAPABILITY_KEY，
// 写入或清除某身份时把它的旧工具标记迁走/删掉，不留复活口。
export const TOOL_SUPPORT_KEY = 'wanshi.tool-support.v1';
export const MEASURED_CAPABILITY_KEY = 'wanshi.measured-capability.v1';
export const TOKEN_CALIBRATION_KEY = 'wanshi.token-calibration.v1';
// 078b-3 E13：v2 结算实验开关（默认关，存 '1' = 开），放设置「功能试用」页。
export const SETTLEMENT_EXPERIMENT_KEY = 'wanshi.settlement-experiment.v1';

export const COMPACTION_THRESHOLD_KEY = 'wanshi.compaction-threshold.v1';
// Module36-P1：录制—回放。录制环形存储（默认只留最近 N 轮创角）与显式开启开关（默认关）。
export const REPLAY_RECORDING_KEY = 'wanshi.replay-recording.v1';
export const REPLAY_RECORDING_ENABLED_KEY = 'wanshi.replay-recording-enabled.v1';
// 外部能力预留（2026-12-08，绽令）：联网搜索、读链接的引擎选择（未接入 / DeepSeek / 自研）。
export const EXTERNAL_PROVIDERS_KEY = 'wanshi.external-providers.v1';

export const TTS_KEY = 'wanshi.tts.key.v1';
export const TTS_VOICE_KEY = 'wanshi.tts.voice.v1';
// 输入框偏好与草稿（2026-12-11，01 输入框运行时）
export const COMPOSER_ENTER_PREF_KEY = 'wanshi.composer.enter-pref.v1';
export const COMPOSER_DRAFT_PREFIX = 'wanshi.composer.draft.';
export const COMPOSER_HISTORY_PREFIX = 'wanshi.composer.history.';
// 阅读位置持久化（2026-12-11，02 视口控制 2b）
export const READING_POSITION_PREFIX = 'wanshi.reading-position.';

// P-B: 本机展示偏好，按存档槽 + 侧栏作用域，不进入世界事实、回放或模型提示。
export const SIDEBAR_OVERVIEW_PREF_PREFIX = 'wanshi.presentation.sidebar-overview.v1.';
