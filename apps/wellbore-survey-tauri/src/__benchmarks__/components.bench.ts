import { bench } from "vitest";
import { filterAndSortGridRows, type GridColumn } from "../components/dataGridModel";
import type { ComputedRow } from "../data/types";

const columns: GridColumn[] = [
  { key: "rowIndex", label: "Row" },
  { key: "md", label: "MD" },
  { key: "tvd", label: "TVD" },
  { key: "rigState", label: "State" },
  { key: "skipReason", label: "Skip" }
];

function makeComputedRows(n: number): ComputedRow[] {
  const base: Omit<ComputedRow, "rowIndex" | "md" | "tvd"> = {
    timestamp: "t",
    holeDepthM: 100,
    bitDepthM: 100,
    gammaMd: null,
    bhaId: null,
    ropMPerHr: null,
    rpm: null,
    torque: null,
    pumpRate1Lpm: null,
    pumpRate2Lpm: null,
    pumpRate3Lpm: null,
    pumpRateTotalLpm: null,
    gx: null,
    gy: null,
    gz: null,
    bx: null,
    by: null,
    bz: null,
    incDeg: 10,
    aziDeg: 20,
    toolfaceDeg: null,
    nearBitIncDeg: null,
    source: "csv",
    cl: null,
    surveySkipped: false,
    skipReason: null,
    surveySource: "none",
    surveyAccepted: false,
    isProjection: false,
    projectionAdvanceMdM: null,
    projectionMethodId: null,
    projectionConfidenceClass: null,
    projectionConfidenceScore: null,
    projectionSelectionReason: null,
    derivedRigState: null,
    derivedAdvanceMdM: null,
    sidetrackId: 0,
    tieOnRowIdx: null,
    parentSidetrackId: null,
    kickoffMd: null,
    isSidetrackKickoff: false,
    gravTotalMg: null,
    magTotalNt: null,
    dipDeg: null,
    qcDebug: null,
    sucopAllow: null,
    sucopState: null,
    sucopMode: null,
    sucopObservability: null,
    sucopPredictedAxialNt: null,
    sucopTotalFieldErrorNt: null,
    sucopAxialFieldErrorNt: null,
    sucopReasonCodes: null,
    sucopDisagreesLegacy: null,
    sucopBzCorrApplied: null,
    incComputedDeg: null,
    aziComputedDeg: null,
    tfComputedDeg: null,
    ns: null,
    ew: null,
    vsec: null,
    rigState: "DRILLING",
    rigSubState: "ROTARY_DRILLING",
    rigStateCode: 1,
    rigStateConfidence: 0.9,
    rigStateReason: "test"
  };
  return Array.from({ length: n }, (_, i) => ({
    ...base,
    rowIndex: i,
    md: 100 + i * 0.5,
    tvd: 99 + i * 0.48,
    skipReason: i % 17 === 0 ? "qc_out_of_range" : null
  }));
}

const gridRows20k = makeComputedRows(20_000);

bench(
  "component_DataGrid_filter_sort_20000_md",
  () => {
    filterAndSortGridRows(gridRows20k, columns, "99", "md", false);
  },
  { time: 2000 }
);

bench(
  "component_DataGrid_sort_only_20000_rowIndex",
  () => {
    filterAndSortGridRows(gridRows20k, columns, "", "rowIndex", false);
  },
  { time: 2000 }
);
