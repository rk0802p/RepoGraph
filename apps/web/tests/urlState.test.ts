import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractGitHubRepoSlug,
  parseUrlState,
  serializeUrlState,
} from "../src/utils/urlState.js";

describe("urlState helper", () => {
  it("parses owner/repo shorthand and full GitHub URLs including .git and trailing slashes", () => {
    assert.deepEqual(parseUrlState("?repo=pmndrs/zustand"), {
      repo: "https://github.com/pmndrs/zustand",
    });

    assert.deepEqual(
      parseUrlState("?repo=https%3A%2F%2Fgithub.com%2Fvitejs%2Fvite%2F"),
      {
        repo: "https://github.com/vitejs/vite",
      }
    );

    assert.deepEqual(
      parseUrlState("?repo=https://www.github.com/expressjs/cors.git"),
      {
        repo: "https://github.com/expressjs/cors",
      }
    );
  });

  it("parses encoded file and impact paths and ignores empty/whitespace params", () => {
    const parsed = parseUrlState(
      "?repo=vitejs/vite&file=packages%2Fvite%2Fsrc%2Fnode%2F__tests__%2FtestUtils.ts&impact=packages%2Fvite%2Fsrc%2Fnode%2Findex.ts"
    );
    assert.deepEqual(parsed, {
      repo: "https://github.com/vitejs/vite",
      file: "packages/vite/src/node/__tests__/testUtils.ts",
      impact: "packages/vite/src/node/index.ts",
    });

    assert.deepEqual(parseUrlState("?repo=%20%20&file=&impact=%09"), {});
  });

  it("rejects non-GitHub URLs and local filesystem paths in both parse and serialize", () => {
    assert.deepEqual(
      parseUrlState("?repo=C%3A%5CUsers%5CRaj%5CRepoGraph&file=C%3A%5Csecret.txt&impact=/Users/raj/app.ts"),
      {}
    );
    assert.deepEqual(
      parseUrlState("?repo=https://gitlab.com/org/repo&file=../outside.ts"),
      {}
    );

    const serializedLocal = serializeUrlState({
      repoUrl: "C:\\D_Folder\\RepoGraph",
      file: "src/index.ts",
      impact: "src/core.ts",
    });
    assert.equal(serializedLocal, "?file=src%2Findex.ts&impact=src%2Fcore.ts");
    assert.equal(extractGitHubRepoSlug("/Users/dev/RepoGraph"), undefined);
  });

  it("serializes remote GitHub repos as compact owner/repo, omits unset fields, and preserves unrelated query params", () => {
    const search = serializeUrlState({
      repoUrl: "https://github.com/vitejs/vite.git",
      file: "packages/vite/src/node/index.ts",
      impact: null,
      existingSearch: "?theme=dark&repo=old/repo&debug=1",
    });
    assert.equal(
      search,
      "?theme=dark&debug=1&repo=vitejs%2Fvite&file=packages%2Fvite%2Fsrc%2Fnode%2Findex.ts"
    );

    const roundTripped = parseUrlState(search);
    assert.deepEqual(roundTripped, {
      repo: "https://github.com/vitejs/vite",
      file: "packages/vite/src/node/index.ts",
    });
  });

  it("returns empty string when all state fields are unset and no unrelated params exist", () => {
    assert.equal(serializeUrlState({ repoUrl: null, file: null, impact: null }), "");
  });
});
