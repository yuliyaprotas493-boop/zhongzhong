export function endpoint(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/chat\/completions(?:\?.*)?$/.test(u)) return u;
  return u + '/chat/completions';
}

/** 拉取模型列表的地址：先去掉末尾的 /chat/completions 再拼 /models（v1.3.9，G1）。 */
export function modelsEndpoint(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (!u) return '';
  u = u.replace(/\/chat\/completions(?:\?.*)?$/, '');
  return u + '/models';
}

