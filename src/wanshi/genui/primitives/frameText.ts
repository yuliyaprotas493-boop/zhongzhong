/** Only labels round. Comparisons, sorting, graph geometry and receipts
 * always consume the unrounded value. Preserve nonzero sub-millisecond data. */
export function frameText(value:number):string {
 if(!Number.isFinite(value))return '—';
 if(value===0||Number.isInteger(value))return String(value);
 return String(Number(Math.abs(value)<0.001 ? value.toPrecision(3) : value.toFixed(3)));
}
