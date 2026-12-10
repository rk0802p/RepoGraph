import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeRepository } from "../src/services/repositoryAnalyzer.js";
import { parseCode } from "../src/services/codeParser.js";
import { resolveImports } from "../src/services/importResolver.js";
import { buildDependencyGraph } from "../src/services/dependencyGraph.js";
import type { SourceFile } from "../src/services/repositoryScanner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(
  __dirname,
  "fixtures",
  "python-relative-imports"
);

describe("COR-04 Python relative import resolution", () => {
  it("resolves fixture relative imports, __init__.py fallback, multi-dot traversal, and above-root safety", async () => {
    const analysis = await analyzeRepository(
      FIXTURE_DIR,
      "python-relative-imports"
    );
    const edges = analysis.graph.edges;

    const findEdge = (source: string, target: string) =>
      edges.find((e) => e.source === source && e.target === target);

    // pkg/consumer.py -> pkg/x.py (from . import x, observed)
    const consumerToX = findEdge("pkg/consumer.py", "pkg/x.py");
    assert.ok(consumerToX, "Expected edge pkg/consumer.py -> pkg/x.py");
    assert.equal(consumerToX.confidence, "observed");
    assert.equal(consumerToX.resolutionMethod, "ast_relative");

    // pkg/consumer.py -> pkg/subpkg/__init__.py (from . import subpkg & from .subpkg import y, observed)
    const consumerToSubpkg = findEdge(
      "pkg/consumer.py",
      "pkg/subpkg/__init__.py"
    );
    assert.ok(
      consumerToSubpkg,
      "Expected edge pkg/consumer.py -> pkg/subpkg/__init__.py"
    );
    assert.equal(consumerToSubpkg.confidence, "observed");
    assert.equal(consumerToSubpkg.resolutionMethod, "ast_relative");

    // pkg/consumer.py -> pkg/mod.py (from .mod import a as b, observed)
    const consumerToMod = findEdge("pkg/consumer.py", "pkg/mod.py");
    assert.ok(consumerToMod, "Expected edge pkg/consumer.py -> pkg/mod.py");
    assert.equal(consumerToMod.confidence, "observed");

    // pkg/consumer.py -> pkg/__init__.py (from . import pkg_symbol fallback, likely)
    const consumerToInit = findEdge("pkg/consumer.py", "pkg/__init__.py");
    assert.ok(
      consumerToInit,
      "Expected fallback edge pkg/consumer.py -> pkg/__init__.py"
    );
    assert.equal(consumerToInit.confidence, "likely");
    assert.equal(consumerToInit.resolutionMethod, "heuristic");

    // pkg/nested/deep.py -> pkg/x.py (from .. import x, observed)
    const deepToX = findEdge("pkg/nested/deep.py", "pkg/x.py");
    assert.ok(deepToX, "Expected edge pkg/nested/deep.py -> pkg/x.py");
    assert.equal(deepToX.confidence, "observed");

    // pkg/nested/deep.py -> pkg/subpkg/__init__.py (from .. import subpkg, observed)
    const deepToSubpkg = findEdge(
      "pkg/nested/deep.py",
      "pkg/subpkg/__init__.py"
    );
    assert.ok(
      deepToSubpkg,
      "Expected edge pkg/nested/deep.py -> pkg/subpkg/__init__.py"
    );
    assert.equal(deepToSubpkg.confidence, "observed");

    // pkg/nested/deep.py -> pkg/__init__.py (from .. import pkg_symbol fallback, likely)
    const deepToInit = findEdge("pkg/nested/deep.py", "pkg/__init__.py");
    assert.ok(
      deepToInit,
      "Expected fallback edge pkg/nested/deep.py -> pkg/__init__.py"
    );
    assert.equal(deepToInit.confidence, "likely");
    assert.equal(deepToInit.resolutionMethod, "heuristic");

    // pkg/nested/deep.py -> top.py (from ... import top, observed)
    const deepToTop = findEdge("pkg/nested/deep.py", "top.py");
    assert.ok(deepToTop, "Expected edge pkg/nested/deep.py -> top.py");
    assert.equal(deepToTop.confidence, "observed");

    // from .... import above_root must not throw or create extra edges
    const deepEdges = edges.filter((e) => e.source === "pkg/nested/deep.py");
    assert.equal(deepEdges.length, 4);

    // noinit/orphan.py has no __init__.py and goes above root -> 0 edges
    const orphanEdges = edges.filter((e) => e.source === "noinit/orphan.py");
    assert.equal(orphanEdges.length, 0);
  });

  it("handles single-line parenthesized imports and mixed module + __init__.py fallback", () => {
    const repoFiles: SourceFile[] = [
      { path: "pkg/__init__.py", language: "Python", extension: ".py" },
      { path: "pkg/a.py", language: "Python", extension: ".py" },
      { path: "pkg/b.py", language: "Python", extension: ".py" },
      { path: "pkg/main.py", language: "Python", extension: ".py" },
    ];
    const source = [
      "from . import (a, b)",
      "from . import (a, reexported_sym)",
    ].join("\n");
    const parsed = parseCode(source, ".py");
    const resolved = resolveImports(repoFiles[3], parsed.imports, repoFiles);

    const aRes = resolved.filter((r) => r.resolvedPath === "pkg/a.py");
    const bRes = resolved.filter((r) => r.resolvedPath === "pkg/b.py");
    const initRes = resolved.filter((r) => r.resolvedPath === "pkg/__init__.py");

    assert.equal(aRes.length, 2);
    assert.equal(aRes[0]?.confidence, "observed");
    assert.equal(bRes.length, 1);
    assert.equal(bRes[0]?.confidence, "observed");
    assert.equal(initRes.length, 1);
    assert.equal(initRes[0]?.confidence, "likely");
    assert.equal(initRes[0]?.resolutionMethod, "heuristic");

    const graph = buildDependencyGraph([
      {
        ...repoFiles[0],
        symbols: [],
        imports: [],
        resolvedImports: [],
        dependencies: [],
      },
      {
        ...repoFiles[1],
        symbols: [],
        imports: [],
        resolvedImports: [],
        dependencies: [],
      },
      {
        ...repoFiles[2],
        symbols: [],
        imports: [],
        resolvedImports: [],
        dependencies: [],
      },
      {
        ...repoFiles[3],
        symbols: parsed.symbols,
        imports: parsed.imports,
        resolvedImports: resolved,
        dependencies: resolved
          .map((r) => r.resolvedPath)
          .filter((p): p is string => Boolean(p)),
      },
    ]);

    assert.equal(
      graph.edges.find((e) => e.target === "pkg/a.py")?.confidence,
      "observed"
    );
    assert.equal(
      graph.edges.find((e) => e.target === "pkg/b.py")?.confidence,
      "observed"
    );
    assert.equal(
      graph.edges.find((e) => e.target === "pkg/__init__.py")?.confidence,
      "likely"
    );
  });

  it("does not resolve above-root dots from root file and preserves absolute Python imports", () => {
    const repoFiles: SourceFile[] = [
      { path: "root_mod.py", language: "Python", extension: ".py" },
      { path: "helper.py", language: "Python", extension: ".py" },
    ];
    const parsed = parseCode(
      [
        "from .. import helper",
        "import helper",
        "import requests",
      ].join("\n"),
      ".py"
    );
    const resolved = resolveImports(repoFiles[0], parsed.imports, repoFiles);

    assert.equal(resolved[0]?.resolvedPath, null);
    assert.equal(resolved[0]?.resolutionMethod, "unresolved");
    assert.equal(resolved[1]?.resolvedPath, "helper.py");
    assert.equal(resolved[1]?.resolutionMethod, "ast_relative");
    assert.equal(resolved[2]?.resolvedPath, null);
    assert.equal(resolved[2]?.resolutionMethod, "external_package");
  });

  it("extracts base module/symbol name (not alias) for `from . import x as y`", () => {
    const repoFiles: SourceFile[] = [
      { path: "pkg/__init__.py", language: "Python", extension: ".py" },
      { path: "pkg/x.py", language: "Python", extension: ".py" },
      { path: "pkg/consumer.py", language: "Python", extension: ".py" },
    ];
    const parsed = parseCode(
      "from . import x as y\nfrom . import pkg_sym as alias_sym\n",
      ".py"
    );

    assert.deepEqual(parsed.imports[0]?.importedNames, ["x"]);
    assert.deepEqual(parsed.imports[1]?.importedNames, ["pkg_sym"]);

    const resolved = resolveImports(repoFiles[2], parsed.imports, repoFiles);
    assert.equal(resolved[0]?.resolvedPath, "pkg/x.py");
    assert.equal(resolved[0]?.confidence, "observed");
    assert.equal(resolved[1]?.resolvedPath, "pkg/__init__.py");
    assert.equal(resolved[1]?.confidence, "likely");
  });
});
