// 修行系统 · 角色信息读取端：从 character Record 窄化读取固定键
// character 容器类型保持 Record<string, unknown> 不变（不擅改既有字段语义）；
// 这里只做类型安全的读取视图，无值返回缺省，不造默认（A01 设计）。
import type { CharacterFields, GameState } from '../types';

export function readCharacter(st: GameState): CharacterFields {
  return (st.character || {}) as CharacterFields;
}
