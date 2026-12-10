import { describe, it } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";

import { analyzeRepository } from "../src/services/repositoryAnalyzer.js";
import { parseCode } from "../src/services/codeParser.js";
import {
  resolveImports,
  createGoModCache,
} from "../src/services/importResolver.js";
import type { SourceFile } from "../src/services/repositoryScanner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(
  __dirname,
  "fixtures",
  "go-internal-imports"
);

describe("COR-04 Go internal package import resolution", () => {
  it("parses grouped import ( // comment, aliased/blank/dot imports, and path strings containing //", () => {
    const goCode = [
      "package main",
      "",
      "import ( // grouped comment",
      '  "fmt"',
      '  "https://example.com/a//b"',
      '  aliasPkg "example.com/acme/app/pkg"',
      '  _ "example.com/acme/app/sideeffect"',
      '  . "example.com/acme/app/localpkg"',
      ")",
    ].join("\n");

    const parsed = parseCode(goCode, ".go");
    const sources = parsed.imports.map((i) => i.source);

    assert.deepEqual(sources, [
      "fmt",
      "https://example.com/a//b",
      "example.com/acme/app/pkg",
      "example.com/acme/app/sideeffect",
      "example.com/acme/app/localpkg",
    ]);
  });

  it("resolves fixture internal packages, longest-prefix replace, filters _test.go/build-ignored/package-mismatch, and ignores external/outside-replace", async () => {
    const analysis = await analyzeRepository(
      FIXTURE_DIR,
      "go-internal-imports"
    );

    const mainEdges = analysis.graph.edges.filter(
      (e) => e.source === "cmd/server/main.go"
    );
    const targets = mainEdges.map((e) => e.target).sort();

    assert.deepEqual(targets, [
      "internal/override/impl.go",
      "pkg/a.go",
      "pkg/b.go",
      "sideeffect/init.go",
    ]);

    for (const edge of mainEdges) {
      assert.equal(edge.confidence, "likely");
      assert.equal(edge.resolutionMethod, "heuristic");
    }

    // Skips pkg/a_test.go, pkg/ignored_new.go, pkg/ignored_old.go, pkg/mismatch.go
    // Longest-prefix replace resolves example.com/acme/app/localpkg -> internal/override/impl.go (not localpkg/shadowed.go)
    // replace example.com/outside/lib => ../../outside-repo produces no edge
    // stdlib & external modules produce no edges
  });

  it("resolves nested module whose path prefixes the outer module's path", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-go-nested-"));
    try {
      await mkdir(path.join(tmpDir, "app"), { recursive: true });
      await mkdir(path.join(tmpDir, "nested", "pkg"), { recursive: true });

      // Outer module path is longer; nested module path is a prefix of outer module path
      await writeFile(
        path.join(tmpDir, "go.mod"),
        "module github.com/org/repo/outer\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "app", "root.go"),
        'package app\n\nimport "github.com/org/repo/outer/app"\n',
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "nested", "go.mod"),
        "module github.com/org/repo\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "nested", "main.go"),
        'package main\n\nimport "github.com/org/repo/pkg"\n',
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "nested", "pkg", "util.go"),
        "package pkg\n\nfunc Util() {}\n",
        "utf8"
      );

      const analysis = await analyzeRepository(tmpDir, "go-nested-prefix");
      const nestedEdges = analysis.graph.edges.filter(
        (e) => e.source === "nested/main.go"
      );

      assert.equal(nestedEdges.length, 1);
      assert.equal(nestedEdges[0]?.target, "nested/pkg/util.go");
      assert.equal(nestedEdges[0]?.confidence, "likely");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles missing go.mod without throwing and creates no edges", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-go-nomod-"));
    try {
      await mkdir(path.join(tmpDir, "pkg"), { recursive: true });
      await writeFile(
        path.join(tmpDir, "main.go"),
        'package main\n\nimport (\n  "fmt"\n  "example.com/missing/pkg"\n)\n',
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "pkg", "a.go"),
        "package pkg\n\nfunc A() {}\n",
        "utf8"
      );

      const goModCache = createGoModCache();
      const files: SourceFile[] = [
        { path: "main.go", language: "Go", extension: ".go" },
        { path: "pkg/a.go", language: "Go", extension: ".go" },
      ];
      const parsed = parseCode(
        'package main\n\nimport (\n  "fmt"\n  "example.com/missing/pkg"\n)\n',
        ".go"
      );
      const resolved = resolveImports(files[0], parsed.imports, files, undefined, {
        rootDirectory: tmpDir,
        goModCache,
      });

      assert.equal(resolved.length, 2);
      assert.equal(resolved[0]?.resolvedPath, null);
      assert.equal(resolved[0]?.resolutionMethod, "external_package");
      assert.equal(resolved[1]?.resolvedPath, null);
      assert.equal(resolved[1]?.resolutionMethod, "external_package");
      assert.equal(goModCache.has(""), true);

      const analysis = await analyzeRepository(tmpDir, "go-no-mod");
      assert.equal(analysis.graph.edges.length, 0);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("caps file-level edges per import at 50 in sorted order and records a limitation entry", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-go-cap-"));
    try {
      await mkdir(path.join(tmpDir, "bigpkg"), { recursive: true });
      await writeFile(
        path.join(tmpDir, "go.mod"),
        "module example.com/captest\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "main.go"),
        'package main\n\nimport "example.com/captest/bigpkg"\n',
        "utf8"
      );

      for (let i = 1; i <= 55; i += 1) {
        const num = String(i).padStart(2, "0");
        await writeFile(
          path.join(tmpDir, "bigpkg", `file_${num}.go`),
          `package bigpkg\n\nfunc Fn${num}() {}\n`,
          "utf8"
        );
      }

      const analysis = await analyzeRepository(tmpDir, "go-cap-50");
      const edges = analysis.graph.edges.filter((e) => e.source === "main.go");

      assert.equal(edges.length, 50);
      const targets = edges.map((e) => e.target).sort();
      assert.equal(targets[0], "bigpkg/file_01.go");
      assert.equal(targets[49], "bigpkg/file_50.go");

      assert.ok(
        analysis.limitations?.some(
          (msg) =>
            msg.includes("example.com/captest/bigpkg") &&
            msg.includes("bigpkg") &&
            msg.includes("50")
        ),
        `Expected 50-edge cap limitation, got: ${JSON.stringify(analysis.limitations)}`
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("deduplicates 50-edge cap limitation entries across multiple importers", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-go-dedupe-"));
    try {
      await mkdir(path.join(tmpDir, "bigpkg"), { recursive: true });
      await writeFile(
        path.join(tmpDir, "go.mod"),
        "module example.com/capdedupe\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "main.go"),
        'package main\n\nimport "example.com/capdedupe/bigpkg"\n',
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "other.go"),
        'package main\n\nimport "example.com/capdedupe/bigpkg"\n',
        "utf8"
      );

      for (let i = 1; i <= 55; i += 1) {
        const num = String(i).padStart(2, "0");
        await writeFile(
          path.join(tmpDir, "bigpkg", `file_${num}.go`),
          `package bigpkg\n\nfunc Fn${num}() {}\n`,
          "utf8"
        );
      }

      const analysis = await analyzeRepository(tmpDir, "go-cap-dedupe");
      const capNotices = (analysis.limitations ?? []).filter(
        (msg) =>
          msg.includes("example.com/capdedupe/bigpkg") && msg.includes("bigpkg")
      );
      assert.equal(capNotices.length, 1);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("breaks dominant-package ties deterministically by directory basename then alphabetical order", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-go-tie-"));
    try {
      await mkdir(path.join(tmpDir, "mydir"), { recursive: true });
      await mkdir(path.join(tmpDir, "otherdir"), { recursive: true });
      await writeFile(
        path.join(tmpDir, "go.mod"),
        "module example.com/tiebreak\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "main.go"),
        [
          "package main",
          "",
          "import (",
          '  "example.com/tiebreak/mydir"',
          '  "example.com/tiebreak/otherdir"',
          ")",
        ].join("\n"),
        "utf8"
      );

      // Tie 1: "alpha" (1) vs "mydir" (1) -> dir basename "mydir" must win even though "alpha" < "mydir"
      await writeFile(
        path.join(tmpDir, "mydir", "a_first.go"),
        "package alpha\n\nfunc A() {}\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "mydir", "b_second.go"),
        "package mydir\n\nfunc B() {}\n",
        "utf8"
      );

      // Tie 2: "zeta" (1) vs "alpha" (1) in "otherdir" -> alphabetically first "alpha" must win
      await writeFile(
        path.join(tmpDir, "otherdir", "a_first.go"),
        "package zeta\n\nfunc Z() {}\n",
        "utf8"
      );
      await writeFile(
        path.join(tmpDir, "otherdir", "b_second.go"),
        "package alpha\n\nfunc A() {}\n",
        "utf8"
      );

      const analysis = await analyzeRepository(tmpDir, "go-tie-break");
      const targets = analysis.graph.edges
        .filter((e) => e.source === "main.go")
        .map((e) => e.target)
        .sort();

      assert.deepEqual(targets, [
        "mydir/b_second.go",
        "otherdir/b_second.go",
      ]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
