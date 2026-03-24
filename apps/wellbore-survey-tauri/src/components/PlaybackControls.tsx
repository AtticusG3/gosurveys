import type { ComputedRow } from "../data/types";

interface Props {
  current: number;
  total: number;
  speed: number;
  playing: boolean;
  currentRow: ComputedRow | null;
  onSeek: (idx: number) => void;
  onPlayToggle: () => void;
  onSpeed: (speed: number) => void;
}

function fmt(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "n/a";
  }
  return value.toFixed(digits);
}

function skipReasonComment(reason: string | null): string {
  if (!reason) {
    return "Accepted: passes current survey accept criteria.";
  }
  const byReason: Record<string, string> = {
    no_candidate: "Rejected: no valid survey candidate for this row.",
    md_nonpositive: "Rejected: MD is non-positive after bit lead offset.",
    qc_out_of_range: "Rejected: failed QC tolerance checks (grav, mag, and/or dip).",
    rig_state_gated: "Rejected: rig state gate excludes this state for surveys.",
    raw_present_no_solution: "Rejected: raw sensors present, but no bridge solution returned.",
    repeat_within_8m: "Rejected: duplicate-like survey within 8 m window.",
    resurvey_or_sidetrack_probe: "Pending: currently treated as resurvey/sidetrack probe.",
    resurvey_artifact_not_divergent: "Rejected: sidetrack probe did not diverge enough from parent.",
    resurvey_artifact_no_tie_on: "Rejected: sidetrack probe has no valid tie-on survey."
  };
  return byReason[reason] ?? `Rejected: ${reason}.`;
}

function rowComment(row: ComputedRow | null): string {
  if (!row) {
    return "No replay row selected.";
  }
  if (row.surveyAccepted) {
    if (row.isSidetrackKickoff) {
      return "Accepted: kickoff survey selected for a new sidetrack branch.";
    }
    return "Accepted: passes rig-state and survey accept criteria.";
  }
  if (row.isProjection) {
    return "Projection: non-survey row projected from last accepted station.";
  }
  return skipReasonComment(row.skipReason);
}

export function PlaybackControls(props: Props): JSX.Element {
  const row = props.currentRow;
  const rigStateLabel = row ? `${row.rigState} / ${row.rigSubState}` : "n/a";
  const holeDepthLabel = row ? fmt(row.holeDepthM, 2) : "n/a";
  const measuredDepthLabel = row ? fmt(row.md, 2) : "n/a";
  const sidetrackLabel = row ? `ST${row.sidetrackId + 1}` : "n/a";
  const comment = rowComment(row);

  return (
    <section className="panel">
      <h2>Replay</h2>
      <div className="playback-row">
        <button onClick={props.onPlayToggle}>{props.playing ? "Pause" : "Play"}</button>
        <select
          className="playback-speed-select"
          aria-label="Replay speed"
          value={props.speed}
          onChange={(e) => props.onSpeed(Number(e.target.value))}
        >
          <option value={1}>1x</option>
          <option value={2}>2x</option>
          <option value={5}>5x</option>
          <option value={10}>10x</option>
        </select>
        <span>
          Row {props.current} / {props.total}
        </span>
      </div>
      <input
        className="replay-slider"
        type="range"
        min={0}
        max={Math.max(0, props.total - 1)}
        step={1}
        value={Math.min(props.current, Math.max(0, props.total - 1))}
        onChange={(e) => props.onSeek(Number(e.target.value))}
      />
      <div className="replay-meta">
        <div className="replay-meta-item">
          <span className="replay-meta-label">Rig State/Sub State</span>
          <strong>{rigStateLabel}</strong>
        </div>
        <div className="replay-meta-item">
          <span className="replay-meta-label">Hole Depth (m)</span>
          <strong>{holeDepthLabel}</strong>
        </div>
        <div className="replay-meta-item">
          <span className="replay-meta-label">Measured Depth (m)</span>
          <strong>{measuredDepthLabel}</strong>
        </div>
        <div className="replay-meta-item">
          <span className="replay-meta-label">ST#</span>
          <strong>{sidetrackLabel}</strong>
        </div>
        <div className="replay-meta-item replay-meta-comments">
          <span className="replay-meta-label">Comments</span>
          <strong>{comment}</strong>
        </div>
      </div>
    </section>
  );
}
