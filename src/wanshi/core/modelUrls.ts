function normalizedBase(url: string): string {
  const base = url.trim().replace(/\/+$/, '');
  // This provider serves the website (HTTP 200) at unversioned paths.
  return /^https:\/\/api\.openai-next\.com$/i.test(base) ? base + '/v1' : base;
}

export function endpoint(url: string): string {
  let u = normalizedBase(url);
  if (!u) return '';
  if (/\/chat\/completions(?:\?.*)?$/.test(u)) return u;
  return u + '/chat/completions';
}

/** 拉取模型列表的地址：先去掉末尾的 /chat/completions 再拼 /models（v1.3.9，G1）。 */
export function modelsEndpoint(url: string): string {
  let u = normalizedBase(url);
  if (!u) return '';
  u = u.replace(/\/chat\/completions(?:\?.*)?$/, '');
  return u + '/models';
}

