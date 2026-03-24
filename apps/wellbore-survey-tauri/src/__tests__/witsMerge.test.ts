import { describe, expect, it } from "vitest";
import type { WitsMappingRow, WitsRecord } from "../data/types";
import { WitsFrameMergeCache, type WitsMergePolicy } from "../data/witsMerge";

const mappings: WitsMappingRow[] = [
  { internalField: "bitDepthM", recordId: "0230" },
  { internalField: "gx", recordId: "1201" },
  { internalField: "gy", recordId: "1202" },
  { internalField: "gz", recordId: "1203" },
  { internalField: "bx", recordId: "1211" },
  { internalField: "by", recordId: "1212" },
  { internalField: "bz", recordId: "1213" }
];

function toMap(records: WitsRecord[]): Map<string, string> {
  return new Map(records.map((record) => [record.recordId, record.value]));
}

const policy: WitsMergePolicy = {
  orderedFields: [
    { internalField: "bitDepthM", maxWaitMs: 0 },
    { internalField: "gx", maxWaitMs: 200 },
    { internalField: "gy", maxWaitMs: 200 },
    { internalField: "gz", maxWaitMs: 200 },
    { internalField: "bx", maxWaitMs: 200 },
    { internalField: "by", maxWaitMs: 200 },
    { internalField: "bz", maxWaitMs: 200 }
  ],
  flushAfterMs: 300,
  maxFramesPerGroup: 3
};

describe("wits frame merge cache", () => {
  it("merges split frames and flushes when ordered fields complete", () => {
    const cache = new WitsFrameMergeCache(policy);

    const first = cache.ingest(
      [
        { recordId: "0230", value: "1000" },
        { recordId: "1201", value: "1" },
        { recordId: "1202", value: "2" },
        { recordId: "1203", value: "3" }
      ],
      0,
      mappings,
      [-999.25]
    );
    expect(first).toHaveLength(0);

    const second = cache.ingest(
      [
        { recordId: "1211", value: "4" },
        { recordId: "1212", value: "5" },
        { recordId: "1213", value: "6" }
      ],
      50,
      mappings,
      [-999.25]
    );

    expect(second).toHaveLength(1);
    const merged = toMap(second[0]);
    expect(merged.get("0230")).toBe("1000");
    expect(merged.get("1201")).toBe("1");
    expect(merged.get("1202")).toBe("2");
    expect(merged.get("1203")).toBe("3");
    expect(merged.get("1211")).toBe("4");
    expect(merged.get("1212")).toBe("5");
    expect(merged.get("1213")).toBe("6");
  });

  it("flushes partial group when next expected field times out", () => {
    const cache = new WitsFrameMergeCache(policy);

    const first = cache.ingest([{ recordId: "0230", value: "1000" }], 0, mappings, [-999.25]);
    expect(first).toHaveLength(0);

    const second = cache.ingest([{ recordId: "1201", value: "1" }], 250, mappings, [-999.25]);
    expect(second).toHaveLength(1);
    expect(toMap(second[0]).get("0230")).toBe("1000");
  });

  it("flushes incomplete group after timeout", () => {
    const cache = new WitsFrameMergeCache(policy);

    cache.ingest([{ recordId: "0230", value: "1000" }], 0, mappings, [-999.25]);
    const beforeTimeout = cache.flushExpired(250);
    expect(beforeTimeout).toHaveLength(0);

    const afterTimeout = cache.flushExpired(300);
    expect(afterTimeout).toHaveLength(1);
    expect(toMap(afterTimeout[0]).get("0230")).toBe("1000");
  });

  it("flushes when max frame count is reached", () => {
    const cache = new WitsFrameMergeCache(policy);

    cache.ingest([{ recordId: "0230", value: "1000" }], 0, mappings, [-999.25]);
    cache.ingest([{ recordId: "1201", value: "1" }], 10, mappings, [-999.25]);
    const third = cache.ingest([{ recordId: "1202", value: "2" }], 20, mappings, [-999.25]);

    expect(third).toHaveLength(1);
    const merged = toMap(third[0]);
    expect(merged.get("0230")).toBe("1000");
    expect(merged.get("1201")).toBe("1");
    expect(merged.get("1202")).toBe("2");
  });

  it("does not advance sequence when fields arrive out of order", () => {
    const cache = new WitsFrameMergeCache(policy);
    cache.ingest([{ recordId: "1201", value: "1" }], 0, mappings, [-999.25]); // gx first (out of order)
    const flushed = cache.ingest([{ recordId: "0230", value: "1000" }], 350, mappings, [-999.25]);
    expect(flushed).toHaveLength(1);
    const merged = toMap(flushed[0]);
    expect(merged.get("1201")).toBe("1");
    expect(merged.get("0230")).toBeUndefined();
  });
});
