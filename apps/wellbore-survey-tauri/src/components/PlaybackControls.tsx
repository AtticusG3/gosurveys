interface Props {
  current: number;
  total: number;
  speed: number;
  playing: boolean;
  onSeek: (idx: number) => void;
  onPlayToggle: () => void;
  onSpeed: (speed: number) => void;
}

export function PlaybackControls(props: Props): JSX.Element {
  return (
    <section className="panel">
      <h2>Replay</h2>
      <div className="playback-row">
        <button onClick={props.onPlayToggle}>{props.playing ? "Pause" : "Play"}</button>
        <label>
          Speed
          <select value={props.speed} onChange={(e) => props.onSpeed(Number(e.target.value))}>
            <option value={1}>1x</option>
            <option value={2}>2x</option>
            <option value={5}>5x</option>
            <option value={10}>10x</option>
          </select>
        </label>
        <span>
          Row {props.current} / {props.total}
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={Math.max(0, props.total - 1)}
        value={Math.min(props.current, Math.max(0, props.total - 1))}
        onChange={(e) => props.onSeek(Number(e.target.value))}
      />
    </section>
  );
}
