export { IfcViewer } from "./viewer";
export type { ViewerOptions, Selection, LoadedModel } from "./viewer";
export { normalizeSpatialTree, collectLocalIds, categoriesFromTree, searchTree, descendantIds, findNode } from "./spatial";
export type { SpatialNode, RawSpatialItem, CategoryGroup } from "./spatial";
export { OpfsModelCache, cacheKeyFor, CACHE_FORMAT } from "./cache";
export type { ModelCache, FileIdentity } from "./cache";
export { buildPropertiesTable, toCsv } from "./table";
export type { Table } from "./table";
export { flattenItemData } from "./properties";
export type { ElementProperties, PropertyGroup, PropertyRow } from "./properties";
export { boxesOverlap, findCandidatePairs } from "./clash/broadphase";
export type { ClashBox, Vec3 } from "./clash/broadphase";
export { parseUnits, buildStoreyTable, aggregateByClass, svgBarChart } from "./reports";
export type { ProjectUnits, UnitInfo, StoreyRow, RawStorey, ClassSummary, MeasureTotal, BarDatum, BarChartOptions } from "./reports";
export { buildReportHtml } from "./report-html";
export type { ReportInput } from "./report-html";
export { materialsFrom, disciplineOf, storeyIndex, loadBearingFrom, summarizeTraceability } from "./traceability";
export type { TraceRecord, TraceSummary, Discipline } from "./traceability";
export { inferHosts, rebarDesignation, summarizeRebars, massKg, bendingSchedule, diameterMmOf, polylineLength, arcLength3, KIND_BY_CLASS } from "./rebar";
export type { RebarRecord, RebarSummary, RebarGroup, HostConfidence, ScheduleRow, ReinforcementKind } from "./rebar";
export { decodeIfcString, parseHeader, scanIfcText, scanIfcBlob, IfcTextScanner } from "./ifc-text";
export type { IfcTextScan, IfcHeader, IfcApplicationInfo, SchemaCheck } from "./ifc-text";
export {
  psetSection,
  orderGroups,
  isEberickPset,
  isEberickApplication,
  eberickInfo,
  parseItemName,
  parseStatus,
  summarizeEberick,
  crossCheckSteel,
  EBERICK_STEEL_LOSS,
  normalizeDiameter,
  splitBarName,
  roleFamily,
  SECTION_LABEL,
} from "./eberick";
export type { EberickSection, EberickElementInfo, EberickRow, EberickSummary, ItemTotal, QuantityItem, SteelCheckRow, DesignStatus } from "./eberick";
export { extractMeshes, transformInterleaved } from "./meshes";
export type { ExtractOptions, ExtractedMesh, ExtractedScene } from "./meshes";
export type { ReinforcementParams } from "./viewer";
export { buildEberickHtml, buildTraceabilityHtml, buildRebarHtml, SERIES_DARK, SERIES_LIGHT, OTHER_COLOR } from "./report-trace";
export type { EberickReportInput } from "./report-trace";
