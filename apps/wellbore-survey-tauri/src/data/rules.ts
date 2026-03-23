import type { RawRow } from "./types";

export interface SurveyGateDecision {
  skipSurvey: boolean;
  reason: string | null;
}

export function shouldSkipSurvey(row: RawRow, prevSurveyRow: RawRow | null): SurveyGateDecision {
  const vectorFields = [row.gx, row.gy, row.gz, row.bx, row.by, row.bz];
  if (vectorFields.some((v) => v === null)) {
    return { skipSurvey: true, reason: "null_vectors" };
  }

  if (prevSurveyRow) {
    const same =
      prevSurveyRow.gx === row.gx &&
      prevSurveyRow.gy === row.gy &&
      prevSurveyRow.gz === row.gz &&
      prevSurveyRow.bx === row.bx &&
      prevSurveyRow.by === row.by &&
      prevSurveyRow.bz === row.bz;
    if (same) {
      return { skipSurvey: true, reason: "repeat_vectors" };
    }
  }

  return { skipSurvey: false, reason: null };
}
