/** Optional source for the existing Media player. Values are model-authored
 * score data, not URLs, programs, presets or executable audio graphs. */
export const MODEL_SCORE = 'model-score';
export const SCORE_VOICES = ['tone','pluck','bell','air'] as const;
export const SCORE_MAX_MS = 16000;
export const SCORE_MAX_EVENTS = 32;
export const SCORE_MAX_OVERLAP = 6;
export type ScoreVoice = typeof SCORE_VOICES[number];
export type ScoreNote = readonly [startMs: number, ms: number, midi: number, level: number, voice: ScoreVoice];
export function validShortScore(value: unknown): value is readonly ScoreNote[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > SCORE_MAX_EVENTS) return false;
  const points: [number,number][] = [];
  for (const note of value) {
    if (!Array.isArray(note) || note.length !== 5) return false;
    const [start,duration,pitch,level,voice] = note;
    if (!Number.isInteger(start) || start < 0 ||
        !Number.isInteger(duration) || duration < 100 || duration > 4000 ||
        start + duration > SCORE_MAX_MS || !Number.isInteger(pitch) || pitch < 36 || pitch > 84 ||
        typeof level !== 'number' || !Number.isFinite(level) || level < 0.05 || level > 1 ||
        !SCORE_VOICES.includes(voice)) return false;
    points.push([start,1],[start+duration,-1]);
  }
  points.sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  let overlap=0;
  return points.every(([,delta]) => (overlap+=delta) <= SCORE_MAX_OVERLAP);
}
