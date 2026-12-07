import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RepositoryExplorer } from "../src/components/explorer/RepositoryExplorer";
import {
  DependencyAtlas,
  SAMPLE_PUBLIC_GITHUB_REPO,
  shouldAutoAnalyzeInitialRepo,
} from "../src/components/graph/DependencyAtlas";

describe("Serverless first screen UI", () => {
  it("disables auto-analysis on mount in serverless mode and enables it locally", () => {
    assert.equal(shouldAutoAnalyzeInitialRepo(true), false);
    assert.equal(shouldAutoAnalyzeInitialRepo(false), true);
    assert.equal(shouldAutoAnalyzeInitialRepo(undefined), true);
  });

  it("shows the GitHub URL form and quick-fill sample button without local RepoGraph prompt", () => {
    const html = renderToStaticMarkup(
      React.createElement(DependencyAtlas, {
        graphData: null,
        files: [],
        repositoryName: "",
        selectedFile: null,
        onSelectFile: () => undefined,
        impactReport: null,
        onClearImpact: () => undefined,
        loading: false,
        isServerless: true,
        onCloneGitHubRepo: () => undefined,
      })
    );

    assert.match(html, /Analyze a public GitHub repository\./);
    assert.match(html, /Public GitHub repository URL/);
    assert.match(html, /Clone &amp; Analyze/);
    assert.match(html, /Quick-fill sample: pmndrs\/zustand/);
    assert.equal(SAMPLE_PUBLIC_GITHUB_REPO, "https://github.com/pmndrs/zustand");
    assert.doesNotMatch(html, /Understand your codebase\. Visually\./);
  });

  it("hides Scanning repository spinner in explorer when serverless initial screen is idle", () => {
    const html = renderToStaticMarkup(
      React.createElement(RepositoryExplorer, {
        repositoryPath: "",
        onRepositoryPathChange: () => undefined,
        onAnalyze: () => undefined,
        onCloneGitHubRepo: () => undefined,
        loading: false,
        error: null,
        analysis: null,
        selectedFile: null,
        onSelectFile: () => undefined,
        impactedPaths: new Set<string>(),
        changedFilePath: null,
        isServerless: true,
      })
    );

    assert.doesNotMatch(html, /Scanning repository\.\.\./);
    assert.match(html, /Clone a public GitHub URL above to explore its files\./);
  });
});
