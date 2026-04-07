import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ClosedLoopPage } from "../closedloop/ClosedLoopPage";

describe("ClosedLoopPage", () => {
  it("renders closed-loop optimisation title and baseline section", () => {
    const html = renderToStaticMarkup(
      <ClosedLoopPage bridgeUrl="http://127.0.0.1:9380" rows={[]} />,
    );
    expect(html).toContain("Closed-Loop Optimisation");
    expect(html).toContain("Baseline Evaluation");
    expect(html).toContain("Offline linear residual");
  });
});
