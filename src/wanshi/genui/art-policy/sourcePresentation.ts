/** Literal source labels only. This does not search, verify, resolve or fetch URLs.
 * Never extract a URL from a sentence, HTML, markdown, or an arbitrary asset id.
 */
export function sourcePresentation(value:unknown, explicitField=false): {text:string;url?:string;prefix?:string} {
  const text=typeof value==='string'?value:'';
  const match=/^(来源[：:]\s*|原文[：:]\s*)?(https:\/\/[^\s<>"'\\]+)$/iu.exec(text);
  if(!match || (!explicitField && !match[1]))return {text};
  const url=match[2]!;
  // Do not interpret punctuation as part of a link or accept deceptive userinfo.
  if(/[。！？；，、）】]$/u.test(url)||/[\u0000-\u001f\u007f-\u009f]/u.test(url))return {text};
  try {
    const parsed=new URL(url);
    if(parsed.protocol!=='https:'||!parsed.hostname||parsed.username||parsed.password)return {text};
    return {text,url,prefix:match[1]??''};
  }catch{return {text};}
}
