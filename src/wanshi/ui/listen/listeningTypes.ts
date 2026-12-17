import type { TtsEngine, TtsPhase } from '../../core/tts'
export interface ListeningState {
  phase: TtsPhase; chapterTitle: string; paragraph: number; total: number; text: string;
  spokenIndex: number | null; provider: TtsEngine | null; error: string | null;
  canPause: boolean; rate: number | null;
  voices: readonly { id: string; label: string; lang: string }[];
  voiceId: string | null; canPrevious: boolean; canNext: boolean;
  /** Explicitly identifies offline sample audio rather than an operating system voice. */
  sample?: boolean;
}
