const TONE_MARKS: Record<string, string> = {
  bold: '锐', sharp: '锐', 锐: '锐',
  steady: '稳', 稳: '稳',
  warm: '缓', gentle: '缓', 缓: '缓',
  risky: '险', risk: '险', danger: '险', 险: '险',
};

export function toneMark(tone: string): string {
  return Object.hasOwn(TONE_MARKS, tone) ? TONE_MARKS[tone] : '策';
}
