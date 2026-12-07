
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  symlink,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { scanRepository, scanRepositoryDetailed } from "../src/services/repositoryScanner.ts";
import { analyzeRepository } from "../src/services/repositoryAnalyzer.ts";

test("discovers supported source files and ignores generated directories", async () => {
  const root = await mkdtemp(
    path.join(os.tmpdir(), "repograph-test-")
  );

  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, "node_modules", "example"), {
      recursive: true,
    });
    await mkdir(path.join(root, "dist"), { recursive: true });

    await writeFile(path.join(root, "src", "App.tsx"), "export {};");
    await writeFile(path.join(root, "src", "server.js"), "export {};");
    await writeFile(path.join(root, "README.md"), "# Example");
    await writeFile(
      path.join(root, "node_modules", "example", "index.js"),
      "ignored"
    );
    await writeFile(path.join(root, "dist", "bundle.js"), "ignored");

    const files = await scanRepository(root);

    assert.deepEqual(
      files.map((file) => file.path),
      ["src/App.tsx", "src/server.js"]
    );

    assert.equal(files[0].language, "TypeScript React");
    assert.equal(files[1].language, "JavaScript");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("analyzes source files inside an audit/ directory when not gitignored", async () => {
  const root = await mkdtemp(
    path.join(os.tmpdir(), "repograph-audit-dir-test-")
  );

  try {
    await mkdir(path.join(root, "audit"), { recursive: true });
    await writeFile(path.join(root, "audit", "check.ts"), "export const ok = true;");

    const files = await scanRepository(root);
    assert.deepEqual(
      files.map((file) => file.path),
      ["audit/check.ts"]
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("skips out-of-root, broken, and cyclic symlinks, records limitations, and still analyzes normal files", async () => {
  const outside = await mkdtemp(path.join(os.tmpdir(), "repograph-outside-"));
  const root = await mkdtemp(path.join(os.tmpdir(), "repograph-symlink-test-"));
  const deletedTarget = path.join(outside, "will-be-deleted");

  try {
    await writeFile(path.join(outside, "secret.ts"), "export const secret = 1;");
    await mkdir(deletedTarget, { recursive: true });
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src", "index.ts"), "export const ok = 42;");

    const linkType = process.platform === "win32" ? "junction" : "dir";
    // 1. Symlink targeting outside repo root
    await symlink(outside, path.join(root, "src", "escape-link"), linkType);
    // 2. Broken / dangling symlink
    await symlink(deletedTarget, path.join(root, "src", "broken-link"), linkType);
    await rm(deletedTarget, { recursive: true, force: true });
    // 3. Symlink directory cycle back to root
    await symlink(root, path.join(root, "src", "cycle-link"), linkType);

    const scanResult = await scanRepositoryDetailed(root);
    assert.deepEqual(
      scanResult.files.map((f) => f.path),
      ["src/index.ts"]
    );
    assert.equal(scanResult.skippedSymlinks, 3);

    const analysis = await analyzeRepository(root, "symlink-test");
    assert.deepEqual(
      analysis.files.map((f) => f.path),
      ["src/index.ts"]
    );
    assert.ok(
      analysis.limitations?.some((msg) => msg.includes("Skipped 3 unsafe or broken symlink(s)")),
      `Expected symlink limitation message, got: ${JSON.stringify(analysis.limitations)}`
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
