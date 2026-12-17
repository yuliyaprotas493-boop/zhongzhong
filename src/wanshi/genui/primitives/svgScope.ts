// Inline SVG IDs are document-global, not local to a <svg>. Never derive them
// from model data: equal specimens can coexist with different optical inputs.
// Client-only runtime; no persistent IDs, state, or allocations per mounted node.
let serial = 0;
export function svgScope(): string { return `zz-observe-${++serial}`; }
