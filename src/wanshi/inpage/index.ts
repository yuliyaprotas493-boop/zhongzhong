// U05-FAST kernel · INPAGE 桥接层出口（K3 Canonical Document + Session + Runtime 桥）。
export { toCanonicalDocument, validateCanonicalDocument, encodeKey, decodeKey, isCanonicalKey, canonicalType, type CanonicalDocument, type CanonicalNode, type CanonicalValidation } from './canonical';
export { InpageSession, type InpageMode, type InpageSessionOptions } from './session';
export { mountComposition, mountHistoryComposition, validateCompositionDocument, type MountedComposition } from './bridge';
export { findInTree, type NodeProjection, type NodeProjectionContext, type ProjectionNode } from './projection';
