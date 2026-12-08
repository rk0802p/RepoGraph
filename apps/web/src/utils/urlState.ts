import { validateGitHubRepoUrlInput } from "@repograph/shared-types";

export interface ParsedUrlState {
  repo?: string;
  file?: string;
  impact?: string;
}

export interface UrlStateInput {
  repoUrl?: string | null;
  file?: string | null;
  impact?: string | null;
  existingSearch?: string;
}

const SHORTHAND_REPO_REGEX = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
const WINDOWS_ABS_PATH_REGEX = /^[A-Za-z]:[\\/]|^\\\\/;
const UNIX_LOCAL_ROOT_REGEX = /^\/(?:Users|home|var|tmp|etc|opt|mnt|Volumes|root|srv|proc|dev|sys)\b/i;

function normalizeGitHubRepoParam(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (WINDOWS_ABS_PATH_REGEX.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith(".")) {
    return undefined;
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    const shorthandMatch = candidate.match(SHORTHAND_REPO_REGEX);
    if (!shorthandMatch) return undefined;
    candidate = `https://github.com/${shorthandMatch[1]}/${shorthandMatch[2]}`;
  }

  const validated = validateGitHubRepoUrlInput(candidate);
  return validated.ok ? validated.canonicalUrl : undefined;
}

function normalizeRepoRelativePath(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (WINDOWS_ABS_PATH_REGEX.test(trimmed) || UNIX_LOCAL_ROOT_REGEX.test(trimmed) || trimmed.startsWith("/")) {
    return undefined;
  }
  const normalized = trimmed.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("../") || normalized === "..") {
    return undefined;
  }
  return normalized;
}

export function extractGitHubRepoSlug(repoUrl?: string | null): string | undefined {
  const canonical = normalizeGitHubRepoParam(repoUrl ?? null);
  if (!canonical) return undefined;
  const validated = validateGitHubRepoUrlInput(canonical);
  return validated.ok ? `${validated.owner}/${validated.repo}` : undefined;
}

export function parseUrlState(search: string): ParsedUrlState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const result: ParsedUrlState = {};

  const repo = normalizeGitHubRepoParam(params.get("repo"));
  if (repo) result.repo = repo;

  const file = normalizeRepoRelativePath(params.get("file"));
  if (file) result.file = file;

  const impact = normalizeRepoRelativePath(params.get("impact"));
  if (impact) result.impact = impact;

  return result;
}

export function serializeUrlState(state: UrlStateInput): string {
  const params = new URLSearchParams(
    state.existingSearch
      ? state.existingSearch.startsWith("?")
        ? state.existingSearch.slice(1)
        : state.existingSearch
      : ""
  );

  params.delete("repo");
  params.delete("file");
  params.delete("impact");

  const slug = extractGitHubRepoSlug(state.repoUrl);
  if (slug) {
    params.set("repo", slug);
  }

  const file = normalizeRepoRelativePath(state.file);
  if (file) {
    params.set("file", file);
  }

  const impact = normalizeRepoRelativePath(state.impact);
  if (impact) {
    params.set("impact", impact);
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}
