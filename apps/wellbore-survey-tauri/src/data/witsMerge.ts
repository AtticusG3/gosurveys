import type { AppSettings, WitsMappingRow, WitsRecord } from "./types";

export interface WitsMergePolicy {
  orderedFields: Array<{ internalField: string; maxWaitMs: number }>;
  flushAfterMs: number;
  maxFramesPerGroup: number;
}

interface PendingGroup {
  firstFrameAtMs: number;
  frameCount: number;
  matchedStepIdx: number;
  lastMatchedAtMs: number | null;
  recordsById: Map<string, string>;
}

export const DEFAULT_WITS_MERGE_POLICY: WitsMergePolicy = {
  orderedFields: [
    { internalField: "bitDepthM", maxWaitMs: 0 },
    { internalField: "gx", maxWaitMs: 12000 },
    { internalField: "gy", maxWaitMs: 12000 },
    { internalField: "gz", maxWaitMs: 12000 },
    { internalField: "bx", maxWaitMs: 12000 },
    { internalField: "by", maxWaitMs: 12000 },
    { internalField: "bz", maxWaitMs: 12000 }
  ],
  flushAfterMs: 90000,
  maxFramesPerGroup: 20
};

function toRecordMap(records: WitsRecord[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const record of records) {
    out.set(record.recordId, record.value);
  }
  return out;
}

function toRecordList(recordsById: Map<string, string>): WitsRecord[] {
  const out: WitsRecord[] = [];
  for (const [recordId, value] of recordsById.entries()) {
    out.push({ recordId, value });
  }
  return out;
}

function isMappedFieldPresentInFrame(
  internalField: string,
  frameRecordsById: Map<string, string>,
  mappings: WitsMappingRow[],
  sentinels: number[]
): boolean {
  const mapping = mappings.find((m) => m.internalField === internalField);
  if (!mapping) return false;
  const raw = frameRecordsById.get(mapping.recordId);
  if (raw === undefined) return false;
  const value = Number(raw);
  return !Number.isNaN(value) && !sentinels.includes(value);
}

function advanceSequence(
  pending: PendingGroup,
  frameRecordsById: Map<string, string>,
  nowMs: number,
  mappings: WitsMappingRow[],
  sentinels: number[],
  policy: WitsMergePolicy
): void {
  let nextIdx = pending.matchedStepIdx + 1;
  while (nextIdx < policy.orderedFields.length) {
    const stepField = policy.orderedFields[nextIdx].internalField;
    if (!isMappedFieldPresentInFrame(stepField, frameRecordsById, mappings, sentinels)) {
      break;
    }
    pending.matchedStepIdx = nextIdx;
    pending.lastMatchedAtMs = nowMs;
    nextIdx += 1;
  }
}

function shouldFlushForSequenceTimeout(pending: PendingGroup, nowMs: number, policy: WitsMergePolicy): boolean {
  if (pending.matchedStepIdx < 0 || pending.matchedStepIdx >= policy.orderedFields.length - 1) {
    return false;
  }
  if (pending.lastMatchedAtMs === null) {
    return false;
  }
  const nextStep = policy.orderedFields[pending.matchedStepIdx + 1];
  return nowMs - pending.lastMatchedAtMs > nextStep.maxWaitMs;
}

function isSequenceComplete(pending: PendingGroup, policy: WitsMergePolicy): boolean {
  if (policy.orderedFields.length === 0) {
    return false;
  }
  return pending.matchedStepIdx >= policy.orderedFields.length - 1;
}

export function buildWitsMergePolicy(settings: AppSettings): WitsMergePolicy {
  const orderedFields = settings.witsMerge.fieldRules
    .map((rule) => ({
      internalField: rule.internalField.trim(),
      maxWaitMs: Math.max(0, Math.round(rule.maxWaitSec * 1000))
    }))
    .filter((rule) => rule.internalField !== "");

  return {
    orderedFields: orderedFields.length > 0 ? orderedFields : DEFAULT_WITS_MERGE_POLICY.orderedFields,
    flushAfterMs: Math.max(1000, Math.round(settings.witsMerge.flushTimeoutSec * 1000)),
    maxFramesPerGroup: Math.max(1, Math.round(settings.witsMerge.maxFramesPerGroup))
  };
}

export class WitsFrameMergeCache {
  private readonly policy: WitsMergePolicy;

  private pending: PendingGroup | null = null;

  constructor(policy: WitsMergePolicy = DEFAULT_WITS_MERGE_POLICY) {
    this.policy = policy;
  }

  ingest(
    records: WitsRecord[],
    nowMs: number,
    mappings: WitsMappingRow[],
    sentinels: number[]
  ): WitsRecord[][] {
    const flushed: WitsRecord[][] = [];
    const frameRecords = toRecordMap(records);

    if (this.pending !== null) {
      if (shouldFlushForSequenceTimeout(this.pending, nowMs, this.policy)) {
        flushed.push(toRecordList(this.pending.recordsById));
        this.pending = null;
      } else if (nowMs - this.pending.firstFrameAtMs >= this.policy.flushAfterMs) {
        flushed.push(toRecordList(this.pending.recordsById));
        this.pending = null;
      } else if (this.pending.frameCount >= this.policy.maxFramesPerGroup) {
        flushed.push(toRecordList(this.pending.recordsById));
        this.pending = null;
      }
    }

    if (this.pending === null) {
      this.pending = {
        firstFrameAtMs: nowMs,
        frameCount: 1,
        matchedStepIdx: -1,
        lastMatchedAtMs: null,
        recordsById: frameRecords
      };
      advanceSequence(this.pending, frameRecords, nowMs, mappings, sentinels, this.policy);
    } else {
      for (const [recordId, value] of frameRecords.entries()) {
        this.pending.recordsById.set(recordId, value);
      }
      this.pending.frameCount += 1;
      advanceSequence(this.pending, frameRecords, nowMs, mappings, sentinels, this.policy);
    }

    if (this.pending !== null) {
      const complete = isSequenceComplete(this.pending, this.policy);
      const timedOut = shouldFlushForSequenceTimeout(this.pending, nowMs, this.policy);
      const hardTimeout = nowMs - this.pending.firstFrameAtMs >= this.policy.flushAfterMs;
      if (complete || timedOut || hardTimeout || this.pending.frameCount >= this.policy.maxFramesPerGroup) {
        flushed.push(toRecordList(this.pending.recordsById));
        this.pending = null;
      }
    }

    return flushed;
  }

  flushExpired(nowMs: number): WitsRecord[][] {
    if (this.pending === null) {
      return [];
    }
    if (nowMs - this.pending.firstFrameAtMs < this.policy.flushAfterMs) {
      return [];
    }
    const out = [toRecordList(this.pending.recordsById)];
    this.pending = null;
    return out;
  }

  // Used via ref in App.tsx; static analysis does not see ref.current calls.
  // fallow-ignore-next-line unused-class-member
  flushAll(): WitsRecord[][] {
    if (this.pending === null) {
      return [];
    }
    const out = [toRecordList(this.pending.recordsById)];
    this.pending = null;
    return out;
  }

  // fallow-ignore-next-line unused-class-member
  msUntilDeadline(nowMs: number): number | null {
    if (this.pending === null) {
      return null;
    }
    const fromFirstFrame = Math.max(0, this.policy.flushAfterMs - (nowMs - this.pending.firstFrameAtMs));
    if (this.pending.matchedStepIdx >= 0 && this.pending.matchedStepIdx < this.policy.orderedFields.length - 1 && this.pending.lastMatchedAtMs !== null) {
      const nextStep = this.policy.orderedFields[this.pending.matchedStepIdx + 1];
      const fromSequence = Math.max(0, nextStep.maxWaitMs - (nowMs - this.pending.lastMatchedAtMs));
      return Math.min(fromFirstFrame, fromSequence);
    }
    return fromFirstFrame;
  }
}
