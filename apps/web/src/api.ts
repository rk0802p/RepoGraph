import type {
  ApiHealth,
  CodeSymbol,
  CodeImport,
  ResolvedImport,
  AnalyzedFile,
  EdgeEvidence,
  DependencyNode,
  DependencyEdge,
  DependencyGraph,
  AnalysisSummary,
  RepositoryAnalysis,
  ImpactedFile,
  ChangeImpactReport,
  FileContentResponse,
  SavedImpactReport,
} from "@repograph/shared-types";

export type {
  ApiHealth,
  CodeSymbol,
  CodeImport,
  ResolvedImport,
  AnalyzedFile,
  EdgeEvidence,
  DependencyNode,
  DependencyEdge,
  DependencyGraph,
  AnalysisSummary,
  RepositoryAnalysis,
  ImpactedFile,
  ChangeImpactReport,
  FileContentResponse,
  SavedImpactReport,
};

const API_URL = import.meta.env?.VITE_API_URL ?? "";

export type RepositoryItem = {
  id: string;
  name: string;
  provider?: string;
  defaultBranch?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type RepositoriesListResponse = {
  repositories: RepositoryItem[];
  total: number;
};

async function request<T>(
  endpoint: string,
  options?: RequestInit
): Promise<T> {
  const response = await fetch(`${API_URL}${endpoint}`, options);

  if (!response.ok) {
    let message = `API request failed: ${response.status}`;

    try {
      const body = await response.json();

      if (typeof body.error === "string") {
        message = body.error;
      }
    } catch {
      // Keep the fallback error message if the response isn't JSON.
    }

    throw new Error(message);
  }

  const canPerf = typeof performance !== "undefined" && typeof performance.mark === "function";
  if (canPerf && endpoint.includes("analyze")) performance.mark("repograph:json-parse:start");
  const data = (await response.json()) as T;
  if (canPerf && endpoint.includes("analyze")) {
    performance.mark("repograph:json-parse:end");
    performance.measure("repograph:json-parse", "repograph:json-parse:start", "repograph:json-parse:end");
  }
  return data;
}

export function checkApiHealth(): Promise<ApiHealth> {
  return request<ApiHealth>("/api/health");
}

export function analyzeRepository(
  repositoryPath: string,
  signal?: AbortSignal
): Promise<RepositoryAnalysis> {
  return request<RepositoryAnalysis>("/api/repositories/analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path: repositoryPath }),
    signal,
  });
}

const GITHUB_SEGMENT_REGEX = /^[A-Za-z0-9_.-]+$/;

export function validateGitHubUrlClient(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "Enter a GitHub repository URL.";
  }
  if (trimmed.includes("\0") || /[;&|`$(){}<>\n\r\t\\'\s"]/.test(trimmed)) {
    return "URL contains disallowed characters.";
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Invalid URL format. Expected https://github.com/<owner>/<repo>.";
  }
  if (parsed.protocol !== "https:") {
    return "Only https:// GitHub URLs are allowed.";
  }
  if (parsed.hostname.toLowerCase() !== "github.com") {
    return "Only github.com repositories are supported.";
  }
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
    return "URL must not include credentials, ports, query strings, or fragments.";
  }
  const segments = parsed.pathname.replace(/^\/+/, "").split("/");
  if (segments.length !== 2) {
    return "URL must match https://github.com/<owner>/<repo>.";
  }
  const [owner, rawRepo] = segments;
  const repo = rawRepo.endsWith(".git") ? rawRepo.slice(0, -4) : rawRepo;
  if (
    !owner ||
    !repo ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    !GITHUB_SEGMENT_REGEX.test(owner) ||
    !GITHUB_SEGMENT_REGEX.test(repo)
  ) {
    return "Invalid GitHub owner or repository name.";
  }
  return null;
}

export function cloneAndAnalyzeRepository(
  url: string
): Promise<RepositoryAnalysis> {
  return request<RepositoryAnalysis>("/api/repositories/clone-analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ url: url.trim() }),
  });
}

export function listRepositories(): Promise<RepositoriesListResponse> {
  return request<RepositoriesListResponse>("/api/repositories");
}

export function fetchFileContent(
  repositoryPath: string,
  filePath: string
): Promise<FileContentResponse> {
  return request<FileContentResponse>(
    `/api/repositories/${encodeURIComponent(repositoryPath)}/file?path=${encodeURIComponent(filePath)}`
  );
}

export function analyzeChangeImpact(
  repositoryPath: string,
  filePath: string
): Promise<ChangeImpactReport> {
  return request<ChangeImpactReport>("/api/repositories/impact", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      path: repositoryPath,
      file: filePath,
    }),
  });
}

export function saveImpactReport(
  repositoryId: string,
  report: ChangeImpactReport
): Promise<SavedImpactReport> {
  return request<SavedImpactReport>(
    `/api/repositories/${encodeURIComponent(repositoryId)}/impact-reports`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ report }),
    }
  );
}

export function fetchSavedImpactReports(
  repositoryId: string
): Promise<{ repository: string; reports: SavedImpactReport[] }> {
  return request<{ repository: string; reports: SavedImpactReport[] }>(
    `/api/repositories/${encodeURIComponent(repositoryId)}/impact-reports`
  );
}

export interface GraphDiagnosticsResponse {
  repository: string;
  scanId: string;
  totalNodes: number;
  totalEdges: number;
  circularDependencies: string[][];
  orphanModules: string[];
  topHubs: Array<{
    path: string;
    inDegree: number;
    outDegree: number;
    totalDegree: number;
  }>;
}

export function fetchDiagnostics(
  repositoryId: string
): Promise<GraphDiagnosticsResponse> {
  return request<GraphDiagnosticsResponse>(
    `/api/repositories/${encodeURIComponent(repositoryId)}/diagnostics`
  );
}

export function formatImpactReportMarkdown(
  repositoryName: string,
  report: ChangeImpactReport
): string {
  const lines: string[] = [
    `# Change Impact Report: ${repositoryName}`,
    ``,
    `- **Changed File:** \`${report.changedFile}\``,
    `- **Total Impacted Files:** ${report.totalImpactedFiles}`,
    `- **Direct Dependents:** ${report.directDependents}`,
    `- **Transitive Dependents:** ${report.transitiveDependents}`,
    ``,
    `## Impacted Files`,
    ``,
  ];

  if (report.impactedFiles.length === 0) {
    lines.push(`No impacted dependents found.`);
  } else {
    for (const item of report.impactedFiles) {
      lines.push(
        `- \`${item.path}\` (${item.relationship}, distance ${item.distance}) — chain: ${item.dependencyChain
          .map((p) => `\`${p}\``)
          .join(" → ")}`
      );
    }
  }

  return lines.join("\n");
}
