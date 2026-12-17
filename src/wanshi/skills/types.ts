export interface SkillIndexEntry { readonly id: string; readonly name: string; readonly category: string; readonly trigger: string }
export interface SkillSpec extends SkillIndexEntry {
  readonly version: null; readonly status: 'candidate'; readonly input: string; readonly output: string;
  readonly constraints: readonly string[]; readonly budget: string;
  readonly evaluation: { readonly positive: string; readonly negative: string; readonly common: string };
  readonly promotion: string; readonly retirement: string; readonly source: string; readonly license: string;
}
