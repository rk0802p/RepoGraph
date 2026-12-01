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

const API_URL = import.meta.env.VITE_API_URL ?? "";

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

  return response.json() as Promise<T>;
}

export function checkApiHealth(): Promise<ApiHealth> {
  return request<ApiHealth>("/api/health");
}

export function analyzeRepository(
  repositoryPath: string
): Promise<RepositoryAnalysis> {
  return request<RepositoryAnalysis>("/api/repositories/analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path: repositoryPath }),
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
