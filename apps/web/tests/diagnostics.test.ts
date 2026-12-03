import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateGitHubUrlClient,
  formatImpactReportMarkdown,
  type GraphDiagnosticsResponse,
} from "../src/api.js";

describe("Web API Client Helpers & Diagnostics Contract", () => {
  it("validateGitHubUrlClient accepts valid GitHub URLs and rejects unsafe inputs", () => {
    assert.equal(validateGitHubUrlClient("https://github.com/rk0802p/RepoGraph"), null);
    assert.equal(validateGitHubUrlClient("https://github.com/rk0802p/RepoGraph.git"), null);
    assert.notEqual(validateGitHubUrlClient(""), null);
    assert.notEqual(validateGitHubUrlClient("http://github.com/a/b"), null);
    assert.notEqual(validateGitHubUrlClient("https://evil.com/a/b"), null);
    assert.notEqual(validateGitHubUrlClient("https://github.com/a/b;rm -rf /"), null);
  });

  it("formats impact report markdown with chain arrows and supports GraphDiagnosticsResponse shape", () => {
    const md = formatImpactReportMarkdown("RepoGraph", {
      changedFile: "src/a.ts",
      totalImpactedFiles: 1,
      directDependents: 1,
      transitiveDependents: 0,
      impactedFiles: [
        {
          path: "src/b.ts",
          distance: 1,
          relationship: "direct",
          dependencyChain: ["src/a.ts", "src/b.ts"],
          importLine: 1,
        },
      ],
    });
    assert.ok(md.includes("`src/a.ts` → `src/b.ts`"));

    const diag: GraphDiagnosticsResponse = {
      repository: "RepoGraph",
      scanId: "scan-1",
      totalNodes: 2,
      totalEdges: 1,
      circularDependencies: [["src/a.ts", "src/b.ts"]],
      orphanModules: [],
      topHubs: [{ path: "src/a.ts", inDegree: 1, outDegree: 1, totalDegree: 2 }],
    };
    assert.equal(diag.circularDependencies.length, 1);
  });
});
