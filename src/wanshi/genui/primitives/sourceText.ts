import { h, type VNode } from 'vue';
import { sourcePresentation } from '../art-policy/sourcePresentation';
/** Native link: never navigate automatically, never treat a supplied URL as verified. */
export function sourceText(value:unknown, explicitField=false): string | (string | VNode)[] {
  const v=sourcePresentation(value,explicitField);
  return v.url?[v.prefix??'',h('a',{class:'g-source-link',href:v.url,target:'_blank',rel:'noopener noreferrer',referrerpolicy:'no-referrer',title:'内容提供的外部地址，未经系统核验'},v.url)]:v.text;
}
