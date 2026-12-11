export { IfcViewer } from "./viewer";
export type { ViewerOptions, Selection, LoadedModel } from "./viewer";
export { normalizeSpatialTree, collectLocalIds } from "./spatial";
export type { SpatialNode, RawSpatialItem } from "./spatial";
export { flattenItemData } from "./properties";
export type { ElementProperties, PropertyGroup, PropertyRow } from "./properties";
export { boxesOverlap, findCandidatePairs } from "./clash/broadphase";
export type { ClashBox, Vec3 } from "./clash/broadphase";
