import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateGitHubUrlClient,
  formatImpactReportMarkdown,
  type GraphDiagnosticsResponse,
} from "../src/api.js";

describe("Web API Client Helpers & Diagnostics Contract", () => {
  it("validateGitHubUrlClient accepts valid GitHub URLs and returns specific errors for invalid inputs", () => {
    // Accepted inputs (including trailing slash, .git, leading/trailing spaces, www.github.com, dots/hyphens/underscores)
    assert.equal(validateGitHubUrlClient("https://github.com/owner/repo"), null);
    assert.equal(validateGitHubUrlClient("https://github.com/owner/repo/"), null);
    assert.equal(validateGitHubUrlClient("https://github.com/owner/repo.git"), null);
    assert.equal(validateGitHubUrlClient("https://www.github.com/owner/repo"), null);
    assert.equal(validateGitHubUrlClient("  https://github.com/owner/repo  "), null);
    assert.equal(validateGitHubUrlClient("https://github.com/my.owner_1-a/my.repo_2-b"), null);

    // Specific, actionable rejections & look-alike hosts
    assert.notEqual(validateGitHubUrlClient(""), null);
    assert.notEqual(validateGitHubUrlClient("http://github.com/a/b"), null);
    assert.notEqual(validateGitHubUrlClient("https://evil.com/a/b"), null);
    assert.notEqual(validateGitHubUrlClient("https://github.com.evil.com/owner/repo"), null);
    assert.notEqual(validateGitHubUrlClient("https://www.github.com.evil.com/owner/repo"), null);
    assert.notEqual(validateGitHubUrlClient("https://api.github.com/owner/repo"), null);
    assert.notEqual(validateGitHubUrlClient("https://github.com/a/b;rm -rf /"), null);

    assert.match(validateGitHubUrlClient("https://github.com/owner") ?? "", /profile URL/i);
    assert.match(validateGitHubUrlClient("https://github.com/owner/repo/tree/main") ?? "", /branch or file link/i);
    assert.match(validateGitHubUrlClient("https://github.com/owner/repo/blob/main/README.md") ?? "", /branch or file link/i);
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
