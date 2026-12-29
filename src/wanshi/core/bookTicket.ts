// A book link is local to the serving computer. Never use an address,
// request target, or model configuration supplied by a shared file.
export function bookTicket(location:Pick<Location,'hostname'|'hash'>) {
  const parts=location.hostname.split('.')
  if (parts.length!==4 || !parts.every(p=>/^\d{1,3}$/.test(p) && Number(p)<=255)) return ''
  const [a,b]=parts.map(Number)
  if (!(a===10 || a===192&&b===168 || a===172&&b>=16&&b<=31)) return ''
  return /^#book=([a-zA-Z0-9_-]{32,64})$/.exec(location.hash)?.[1] ?? ''
}

export const BOOK_LIMIT=8*1024*1024
export function isBookOnly(value:unknown) {
  if(!value || typeof value!=='object' || Array.isArray(value)) return false
  const data=value as Record<string,unknown>
  return data.format==='wanshi-xiuzhen-save' && !!data.state &&
    Object.keys(data).every(name=>['format','version','state'].includes(name))
}
