// Adapt only literary guidance at the two places where a life contract is built.
// Auth, accounting, choice syntax, retries and the final red lines are shared.
export function mortalContract(text: string): string {
  // 综合版倾向旧版：篇幅下限与整章参考保留旧口径（900–1500/2000），不做软化替换。
  return text
    .replace('写长篇前，一次在后台抓住故事里最重要的一项决定——谁迟早必须选择什么，哪些人的利益使他们试图改变这个选择；并为主要人物各记',
      '当人物的愿望与别人的打算相遇时，想清各人有什么理由坚持、退让或另谋出路。为主要人物各记')
    .replace('至少一方承担真实、难以撤回的代价；不设牺牲配额，可合理获胜但须有代价。','付出过的努力算数，可以赢得干净。')
    .replace('到期兑现或明示失效，本卷钩子本卷还。','按实际期限与因果兑现或失效，允许跨卷。');
}
