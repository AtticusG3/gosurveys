export interface SidetrackColorSet {
  survey: string;
  projection: string;
}

const SIDETRACK_COLOR_SETS: SidetrackColorSet[] = [
  { survey: "#4da3ff", projection: "#1a5f99" },
  { survey: "#ff6b6b", projection: "#993f3f" },
  { survey: "#ffa94d", projection: "#996630" },
  { survey: "#a78bfa", projection: "#6b5b99" },
  { survey: "#38bdf8", projection: "#216e94" },
  { survey: "#f472b6", projection: "#934469" },
  { survey: "#34d399", projection: "#1f7a63" },
  { survey: "#facc15", projection: "#9a7f0f" },
  { survey: "#60a5fa", projection: "#2f5f93" },
  { survey: "#fb7185", projection: "#9b4656" },
  { survey: "#22d3ee", projection: "#1a7a8a" },
  { survey: "#c084fc", projection: "#6c4c92" },
  { survey: "#4ade80", projection: "#2e8a52" },
  { survey: "#f59e0b", projection: "#9a6408" },
  { survey: "#2dd4bf", projection: "#1d8276" },
  { survey: "#e879f9", projection: "#9449a0" }
];

export function getSidetrackColorSet(sidetrackIndex: number): SidetrackColorSet {
  return SIDETRACK_COLOR_SETS[sidetrackIndex % SIDETRACK_COLOR_SETS.length];
}
