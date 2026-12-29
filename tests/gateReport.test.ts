import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import {
  buildSuppressed,
  loadExceptionRecords,
  parseDeadCode,
  parseDisabledRules,
  selectGateChecks,
} from "../src/application/gateReport.js";
import type { GateCheck } from "../src/application/gateReport.js";

const ROOT = resolve("/work");

function check(name: GateCheck["name"], summary: string): GateCheck {
  return { exitCode: 0, name, script: name, status: "passed", summary, timedOut: false, truncated: false };
}

describe("gateReport", () => {
  it("selects only checks with a matching script", () => {
    const selected = selectGateChecks({ "lint:architecture": "x", knip: "y", lint: "z" });
    expect(selected.map((item) => item.name)).toEqual(["architecture", "quality", "dead-code"]);
  });

  it("separates dead code into unused files, exports, and types", () => {
    const summary = [
      "src/shared/lib/orphan.ts",
      "src/features/orders/model/order.selectors.ts: unused export",
      "src/entities/order/model/order.types.ts: unused type",
    ].join("\n");
    const breakdown = parseDeadCode(summary);
    expect(breakdown.unusedFiles).toEqual(["src/shared/lib/orphan.ts"]);
    expect(breakdown.unusedExports).toEqual(["src/features/orders/model/order.selectors.ts"]);
    expect(breakdown.unusedTypes).toEqual(["src/entities/order/model/order.types.ts"]);
  });

  it("reports disabled rules and treats an unrecorded suppression as unresolved", () => {
    const disabled = parseDisabledRules([check("quality", "error  Disabled rule: jst/no-unexplained-disable\n")]);
    expect(disabled).toEqual(["jst/no-unexplained-disable"]);
    const suppressed = buildSuppressed(disabled, []);
    expect(suppressed).toEqual([{ file: "", resolved: false, rule: "jst/no-unexplained-disable" }]);
  });

  it("resolves a suppression only with an active exception record", () => {
    const suppressed = buildSuppressed(
      ["jst/no-unexplained-disable"],
      [
        {
          active: true,
          expired: false,
          expiresAt: "2099-01-01",
          file: "src/features/orders/ui/orders.component.tsx",
          id: "e-1",
          owner: "team",
          reason: "legacy",
          rule: "jst/no-unexplained-disable",
        },
      ],
    );
    expect(suppressed).toEqual([
      {
        exceptionId: "e-1",
        file: "src/features/orders/ui/orders.component.tsx",
        resolved: true,
        rule: "jst/no-unexplained-disable",
      },
    ]);
  });

  it("returns no exceptions when the project has no exception file", () => {
    expect(loadExceptionRecords(ROOT)).toEqual({ active: [], expired: [] });
  });

});

	describe("consistency", () => {
	it("selects the consistency check when the project declares check:policy", () => {
		const selected = selectGateChecks({ "check:policy": "jst-lint consistency" });
		expect(selected).toEqual([
		{ name: "consistency", script: "check:policy" },
		]);
	});

	it("omits the consistency check when check:policy is absent", () => {
		const selected = selectGateChecks({ lint: "eslint" });
		expect(selected.map((item) => item.name)).not.toContain("consistency");
	});
	});
