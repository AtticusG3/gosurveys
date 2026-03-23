import type { AppSettings, ComputedRow, RawRow } from "../data/types";
import { computeMwdBatch, recalcChain } from "./bridgeClient";
import { degToRad, radToDeg } from "./units";

export interface ProcessResult {
  rows: ComputedRow[];
  errors: string[];
}

interface SurveyCandidate {
  rowIdx: number;
  rowIndex: number;
  md: number;
  incDeg: number;
  aziDeg: number;
  tfDeg: number | null;
  source: "raw_mwd" | "fallback_inc_azi";
}

interface AcceptedSurvey extends SurveyCandidate {
  sidetrackId: number;
  tieOnRowIdx: number | null;
}

interface SolvedSurvey {
  rowIdx: number;
  md: number;
  incDeg: number;
  aziDeg: number;
  tvd: number;
  ns: number;
  ew: number;
  vsec: number;
}

function normalizeAziDeg(v: number): number {
  let out = v % 360;
  if (out < 0) out += 360;
  return out;
}

function aziDiffDeg(a: number, b: number): number {
  const da = Math.abs(normalizeAziDeg(a) - normalizeAziDeg(b));
  return Math.min(da, 360 - da);
}

const MILLIGAL_PER_G = 980665;
const NANOTESLA_PER_GAUSS = 100000;
const QC_LIMITS = {
  gravMinMg: 930000,
  gravMaxMg: 1030000,
  magMinNt: 20000,
  magMaxNt: 70000,
  dipMinDeg: -90,
  dipMaxDeg: 90
};

function inRange(v: number, min: number, max: number): boolean {
  return v >= min && v <= max;
}

function projectFromSurvey(base: SolvedSurvey, md: number, vsaDeg: number): Pick<ComputedRow, "tvd" | "ns" | "ew" | "vsec"> {
  const deltaMd = md - base.md;
  if (deltaMd <= 0) {
    return { tvd: base.tvd, ns: base.ns, ew: base.ew, vsec: base.vsec };
  }

  const inc = degToRad(base.incDeg);
  const azi = degToRad(base.aziDeg);
  const vsa = degToRad(vsaDeg);

  const dTvd = deltaMd * Math.cos(inc);
  const dNs = deltaMd * Math.sin(inc) * Math.cos(azi);
  const dEw = deltaMd * Math.sin(inc) * Math.sin(azi);
  const dVsec = dNs * Math.cos(vsa) + dEw * Math.sin(vsa);

  return {
    tvd: base.tvd + dTvd,
    ns: base.ns + dNs,
    ew: base.ew + dEw,
    vsec: base.vsec + dVsec
  };
}

export async function processRows(settings: AppSettings, rows: RawRow[]): Promise<ProcessResult> {
  const errors: string[] = [];
  const enableRawSensorSurveys = settings.enableRawSensorSurveys !== false;
  const enableFallbackSurveys = settings.enableFallbackSurveys !== false;
  const out: ComputedRow[] = rows.map((row) => ({
    ...row,
    md: row.bitDepthM === null ? null : row.bitDepthM - settings.bitLeadM,
    surveySkipped: true,
    skipReason: "no_candidate",
    surveySource: "none",
    surveyAccepted: false,
    isProjection: false,
    sidetrackId: 0,
    gravTotalMg: null,
    magTotalNt: null,
    dipDeg: null,
    incComputedDeg: null,
    aziComputedDeg: null,
    tfComputedDeg: null,
    tvd: null,
    ns: null,
    ew: null,
    vsec: null
  }));

  const so = settings.sensorOrientation;
  const rawPresentRows = new Set<number>();
  const rawCandidates: Array<{ idx: number; gx: number; gy: number; gz: number; bx: number; by: number; bz: number }> = [];
  for (let i = 0; i < out.length; i += 1) {
    const row = out[i];
    if (row.gx === null || row.gy === null || row.gz === null || row.bx === null || row.by === null || row.bz === null) continue;
    rawPresentRows.add(i);

    const gx = row.gx * so.gxSign;
    const gy = row.gy * so.gySign;
    const gz = row.gz * so.gzSign;
    const bx = row.bx * so.bxSign;
    const by = row.by * so.bySign;
    const bz = row.bz * so.bzSign;

    const gravTotalMg = Math.hypot(gx, gy, gz) * MILLIGAL_PER_G;
    const magTotalNt = Math.hypot(bx, by, bz) * NANOTESLA_PER_GAUSS;
    const dipDeg = radToDeg(Math.atan2(bz, Math.hypot(bx, by)));

    row.gravTotalMg = gravTotalMg;
    row.magTotalNt = magTotalNt;
    row.dipDeg = dipDeg;

    const gravOk = inRange(gravTotalMg, QC_LIMITS.gravMinMg, QC_LIMITS.gravMaxMg);
    const magOk = inRange(magTotalNt, QC_LIMITS.magMinNt, QC_LIMITS.magMaxNt);
    const dipOk = inRange(dipDeg, QC_LIMITS.dipMinDeg, QC_LIMITS.dipMaxDeg);
    if (!gravOk || !magOk || !dipOk) {
      row.skipReason = "qc_out_of_range";
      continue;
    }
    if (row.md === null || row.md <= 0) {
      row.skipReason = "md_nonpositive";
      continue;
    }
    if (enableRawSensorSurveys) {
      rawCandidates.push({ idx: i, gx, gy, gz, bx, by, bz });
    }
  }

  const rawSolvedByIndex = new Map<number, { incDeg: number; aziDeg: number; tfDeg: number }>();
  let bridgeUnavailable = false;
  if (rawCandidates.length > 0) {
    try {
      const batch = await computeMwdBatch(
        settings,
        rawCandidates.map((c) => ({ gx: c.gx, gy: c.gy, gz: c.gz, bx: c.bx, by: c.by, bz: c.bz }))
      );
      for (let i = 0; i < rawCandidates.length; i += 1) {
        const solved = batch.results[i];
        if (!solved) {
          if (batch.errors[i]) {
            errors.push(`row ${rows[rawCandidates[i].idx].rowIndex}: mwd ${batch.errors[i]}`);
          }
          continue;
        }
        rawSolvedByIndex.set(rawCandidates[i].idx, solved);
      }
    } catch (err) {
      bridgeUnavailable = true;
      errors.push(`bridge_unreachable ${settings.bridgeUrl} (check bridge process and CORS)`);
      errors.push(`mwd_batch ${String(err)}`);
    }
  }

  const candidatesByRow = new Map<number, SurveyCandidate>();
  let lastFallbackInc: number | null = null;
  let lastFallbackAzi: number | null = null;
  for (let i = 0; i < out.length; i += 1) {
    const row = out[i];
    if (row.md === null || row.md <= 0) {
      if (row.md !== null && row.md <= 0 && row.skipReason === "no_candidate") {
        row.skipReason = "md_nonpositive";
      }
      continue;
    }
    const rawSolved = rawSolvedByIndex.get(i);
    if (rawSolved) {
      candidatesByRow.set(i, {
        rowIdx: i,
        rowIndex: row.rowIndex,
        md: row.md,
        incDeg: rawSolved.incDeg,
        aziDeg: rawSolved.aziDeg,
        tfDeg: rawSolved.tfDeg,
        source: "raw_mwd"
      });
      lastFallbackInc = null;
      lastFallbackAzi = null;
      continue;
    }
    if (enableRawSensorSurveys && rawPresentRows.has(i)) {
      if (row.skipReason === "no_candidate") {
        row.skipReason = "raw_present_no_solution";
      }
      lastFallbackInc = null;
      lastFallbackAzi = null;
      continue;
    }
    if (enableFallbackSurveys && row.incDeg !== null && row.aziDeg !== null) {
      const incChanged = lastFallbackInc === null || Math.abs(row.incDeg - lastFallbackInc) > 0.005;
      const aziChanged = lastFallbackAzi === null || aziDiffDeg(row.aziDeg, lastFallbackAzi) > 0.005;
      lastFallbackInc = row.incDeg;
      lastFallbackAzi = row.aziDeg;
      if (incChanged || aziChanged) {
        candidatesByRow.set(i, {
          rowIdx: i,
          rowIndex: row.rowIndex,
          md: row.md,
          incDeg: row.incDeg,
          aziDeg: row.aziDeg,
          tfDeg: row.toolfaceDeg,
          source: "fallback_inc_azi"
        });
      }
    }
  }

  const sidetrackSurveys = new Map<number, AcceptedSurvey[]>();
  sidetrackSurveys.set(0, []);
  let currentSidetrack = 0;
  let lastAccepted: AcceptedSurvey | null = null;
  let sidetrackProbe: SurveyCandidate[] = [];

  for (let i = 0; i < out.length; i += 1) {
    out[i].sidetrackId = currentSidetrack;
    const candidate = candidatesByRow.get(i);
    if (!candidate) continue;

    const acceptIntoCurrent = (): void => {
      const accepted: AcceptedSurvey = {
        ...candidate,
        sidetrackId: currentSidetrack,
        tieOnRowIdx: null
      };
      if (!sidetrackSurveys.has(currentSidetrack)) sidetrackSurveys.set(currentSidetrack, []);
      sidetrackSurveys.get(currentSidetrack)?.push(accepted);
      out[i].surveyAccepted = true;
      out[i].surveySkipped = false;
      out[i].skipReason = null;
      out[i].surveySource = candidate.source;
      out[i].sidetrackId = currentSidetrack;
      out[i].incComputedDeg = candidate.incDeg;
      out[i].aziComputedDeg = candidate.aziDeg;
      out[i].tfComputedDeg = candidate.tfDeg;
      lastAccepted = accepted;
      sidetrackProbe = [];
    };

    if (!lastAccepted) {
      acceptIntoCurrent();
      continue;
    }

    if (candidate.md > lastAccepted.md) {
      const closeRepeat =
        candidate.md-lastAccepted.md <= 8 &&
        Math.abs(candidate.incDeg - lastAccepted.incDeg) <= 0.1 &&
        aziDiffDeg(candidate.aziDeg, lastAccepted.aziDeg) <= 0.1;

      if (closeRepeat) {
        out[i].surveyAccepted = false;
        out[i].surveySkipped = true;
        out[i].skipReason = "repeat_within_8m";
        out[i].surveySource = candidate.source;
        out[i].incComputedDeg = lastAccepted.incDeg;
        out[i].aziComputedDeg = lastAccepted.aziDeg;
        out[i].tfComputedDeg = lastAccepted.tfDeg;
        continue;
      }
      acceptIntoCurrent();
      continue;
    }

    // Potential sidetrack: backward/equal MD candidate, require 3 forward candidates to confirm.
    out[i].surveySource = candidate.source;
    out[i].surveySkipped = true;
    out[i].surveyAccepted = false;
    out[i].skipReason = "resurvey_or_sidetrack_probe";
    if (sidetrackProbe.length === 0) {
      sidetrackProbe.push(candidate);
    } else {
      const lastProbe = sidetrackProbe[sidetrackProbe.length - 1];
      if (candidate.md > lastProbe.md) {
        sidetrackProbe.push(candidate);
      } else {
        sidetrackProbe = [candidate];
      }
    }

    if (sidetrackProbe.length >= 3) {
      const newSidetrack = currentSidetrack + 1;
      const prevTrack = sidetrackSurveys.get(currentSidetrack) ?? [];
      const kickoffMd = sidetrackProbe[0].md;
      let tieOn = prevTrack[0] ?? null;
      for (const s of prevTrack) {
        if (s.md <= kickoffMd) {
          tieOn = s;
        } else {
          break;
        }
      }

      currentSidetrack = newSidetrack;
      sidetrackSurveys.set(currentSidetrack, []);
      for (const probe of sidetrackProbe) {
        const accepted: AcceptedSurvey = {
          ...probe,
          sidetrackId: currentSidetrack,
          tieOnRowIdx: tieOn ? tieOn.rowIdx : null
        };
        sidetrackSurveys.get(currentSidetrack)?.push(accepted);
        out[probe.rowIdx].sidetrackId = currentSidetrack;
        out[probe.rowIdx].surveyAccepted = true;
        out[probe.rowIdx].surveySkipped = false;
        out[probe.rowIdx].skipReason = null;
        out[probe.rowIdx].surveySource = probe.source;
        out[probe.rowIdx].incComputedDeg = probe.incDeg;
        out[probe.rowIdx].aziComputedDeg = probe.aziDeg;
        out[probe.rowIdx].tfComputedDeg = probe.tfDeg;
      }
      lastAccepted = sidetrackSurveys.get(currentSidetrack)?.at(-1) ?? null;
      sidetrackProbe = [];
    } else {
      out[i].incComputedDeg = lastAccepted.incDeg;
      out[i].aziComputedDeg = lastAccepted.aziDeg;
      out[i].tfComputedDeg = lastAccepted.tfDeg;
    }
  }

  const solvedByRow = new Map<number, SolvedSurvey>();
  const sortedSidetrackIds = [...sidetrackSurveys.keys()].sort((a, b) => a - b);
  for (const sidetrackId of sortedSidetrackIds) {
    const surveys = sidetrackSurveys.get(sidetrackId) ?? [];
    if (surveys.length === 0) continue;

    let anchor = {
      md: settings.anchor.md,
      inc: settings.anchor.incDeg,
      azi: settings.anchor.aziDeg,
      tvd: settings.anchor.tvd,
      ns: settings.anchor.ns,
      ew: settings.anchor.ew,
      vsec: 0
    };
    const tieOnRowIdx = surveys[0].tieOnRowIdx;
    if (tieOnRowIdx !== null) {
      const tied = solvedByRow.get(tieOnRowIdx);
      if (tied) {
        anchor = {
          md: tied.md,
          inc: tied.incDeg,
          azi: tied.aziDeg,
          tvd: tied.tvd,
          ns: tied.ns,
          ew: tied.ew,
          vsec: tied.vsec
        };
      }
    }

    if (bridgeUnavailable) {
      errors.push(`sidetrack_${sidetrackId} skipped bridge unavailable`);
      continue;
    }

    try {
      const solved = await recalcChain(
        {
          ...settings,
          anchor: {
            md: anchor.md,
            tvd: anchor.tvd,
            ns: anchor.ns,
            ew: anchor.ew,
            incDeg: anchor.inc,
            aziDeg: anchor.azi
          }
        },
        surveys.map((s) => ({
          md: s.md,
          inc: s.incDeg,
          azi: s.aziDeg
        }))
      );

      for (let i = 0; i < surveys.length; i += 1) {
        const s = surveys[i];
        const solvedStation = solved[i];
        if (!solvedStation) continue;
        solvedByRow.set(s.rowIdx, {
          rowIdx: s.rowIdx,
          md: solvedStation.md,
          incDeg: solvedStation.inc,
          aziDeg: solvedStation.azi,
          tvd: solvedStation.tvd ?? 0,
          ns: solvedStation.ns ?? 0,
          ew: solvedStation.ew ?? 0,
          vsec: solvedStation.vSec ?? 0
        });
      }
    } catch (err) {
      errors.push(`sidetrack_${sidetrackId}_recalc ${String(err)}`);
    }
  }

  // Fill coordinates: accepted surveys use solved coordinates; non-survey rows are projections from last accepted survey in same sidetrack.
  const lastSolvedBySidetrack = new Map<number, SolvedSurvey>();
  for (let i = 0; i < out.length; i += 1) {
    const solved = solvedByRow.get(i);
    if (solved) {
      out[i].incComputedDeg = solved.incDeg;
      out[i].aziComputedDeg = solved.aziDeg;
      out[i].tvd = solved.tvd;
      out[i].ns = solved.ns;
      out[i].ew = solved.ew;
      out[i].vsec = solved.vsec;
      lastSolvedBySidetrack.set(out[i].sidetrackId, solved);
      continue;
    }

    const md = out[i].md;
    const base = lastSolvedBySidetrack.get(out[i].sidetrackId);
    if (md !== null && base && md >= base.md) {
      const p = projectFromSurvey(base, md, settings.vsaDeg);
      out[i].tvd = p.tvd;
      out[i].ns = p.ns;
      out[i].ew = p.ew;
      out[i].vsec = p.vsec;
      out[i].incComputedDeg = base.incDeg;
      out[i].aziComputedDeg = base.aziDeg;
      out[i].isProjection = true;
    }
  }

  return { rows: out, errors };
}
