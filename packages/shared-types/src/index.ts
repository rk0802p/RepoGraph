/**
 * @repograph/shared-types
 * Core domain entities, API schemas, and graph data structures for RepoGraph.
 */

// ==========================================
// 1. REPOSITORY & REVISION ENTITIES
// ==========================================

export type GitProvider = 'github' | 'gitlab' | 'bitbucket' | 'local';

export interface Repository {
  id: string;
  name: string;
  ownerId?: string;
  provider: GitProvider;
  remoteUrl?: string;
  defaultBranch: string;
  createdAt: string;
  updatedAt: string;
}

export type RevisionIndexingStatus =
  | 'queued'
  | 'cloning'
  | 'parsing'
  | 'graph_building'
  | 'embedding'
  | 'ready'
  | 'failed'
  | 'partial';

export interface RepositoryRevision {
  id: string;
  repositoryId: string;
  commitSha: string;
  branch?: string;
  status: RevisionIndexingStatus;
  progressPercent: number;
  indexedAt?: string;
  errorMessage?: string;
  totalFiles: number;
  totalSymbols: number;
  totalEdges: number;
}

// ==========================================
// 2. FILES & SYMBOLS
// ==========================================

export type SupportedLanguage =
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'go'
  | 'rust'
  | 'java'
  | 'json'
  | 'markdown'
  | 'unknown';

export type FileParseStatus = 'pending' | 'success' | 'partial' | 'failed' | 'skipped';

export interface SourceFile {
  id: string;
  revisionId: string;
  path: string;
  language: SupportedLanguage;
  contentHash: string;
  sizeBytes: number;
  lineCount: number;
  parseStatus: FileParseStatus;
  parseErrors?: string[];
}

export type SymbolKind =
  | 'module'
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type_alias'
  | 'enum'
  | 'variable'
  | 'constant'
  | 'api_route'
  | 'test_suite'
  | 'test_case';

export interface SourceSpan {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface IndexedSymbol {
  id: string;
  fileId: string;
  revisionId: string;
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  span: SourceSpan;
  signature?: string;
  docstring?: string;
  isExported: boolean;
  parentSymbolId?: string;
}

// ==========================================
// 3. GRAPH EDGES & RELATIONSHIPS
// ==========================================

export type RelationType =
  | 'CALLS'
  | 'IMPORTS'
  | 'EXPORTS'
  | 'DEFINES'
  | 'EXTENDS'
  | 'IMPLEMENTS'
  | 'USES_TYPE'
  | 'TESTS'
  | 'EXPOSES_ROUTE'
  | 'READS_STATE'
  | 'WRITES_STATE';

export type ResolutionMethod =
  | 'ast_syntax'
  | 'compiler_metadata'
  | 'import_table'
  | 'framework_convention'
  | 'monorepo_workspace'
  | 'tsconfig_alias'
  | 'heuristic'
  | 'llm_inferred';

export type ConfidenceCategory = 'observed' | 'likely' | 'uncertain';

export interface GraphEdge {
  id: string;
  revisionId: string;
  sourceId: string; // symbol or file ID
  targetId: string; // symbol or file ID
  relationType: RelationType;
  resolutionMethod: ResolutionMethod;
  confidence: ConfidenceCategory;
  sourceSpan?: SourceSpan;
  rationale?: string;
}

export interface GraphNeighborhood {
  rootSymbolId: string;
  depth: number;
  nodes: IndexedSymbol[];
  edges: GraphEdge[];
  metadata: {
    truncated: boolean;
    totalConnected: number;
  };
}

// ==========================================
// 4. CODE RETRIEVAL & SEARCH
// ==========================================

export type SearchMode = 'lexical' | 'structural' | 'semantic' | 'hybrid';

export interface SearchQuery {
  query: string;
  mode: SearchMode;
  repositoryId: string;
  revisionId?: string;
  limit?: number;
  language?: SupportedLanguage;
  symbolKinds?: SymbolKind[];
}

export interface SearchResultItem {
  symbolId?: string;
  fileId: string;
  filePath: string;
  symbolName?: string;
  symbolKind?: SymbolKind;
  lineSpan: { start: number; end: number };
  snippet: string;
  score: number;
  matchReason: string;
}

export interface SearchResponse {
  results: SearchResultItem[];
  totalMatches: number;
  executionTimeMs: number;
  modeUsed: SearchMode;
}

// ==========================================
// 5. CHANGE-IMPACT ANALYSIS & AI REASONING
// ==========================================

export type ImpactPriority = 'high' | 'medium' | 'needs_inspection';

export interface ChangedFileDiff {
  path: string;
  oldPath?: string;
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  changedLineRanges: Array<{ start: number; end: number }>;
}

export interface ImpactFinding {
  id: string;
  targetSymbolId: string;
  targetSymbolName: string;
  targetFilePath: string;
  priority: ImpactPriority;
  confidenceLabel: ConfidenceCategory;
  dependencyPath: string[]; // chain of symbol IDs or names
  rationale: string;
  suggestedTests: Array<{
    symbolId: string;
    name: string;
    filePath: string;
    isConfirmed: boolean;
  }>;
}

export interface ImpactAnalysisReport {
  id: string;
  repositoryId: string;
  baseRevisionSha: string;
  targetRevisionSha?: string;
  createdAt: string;
  summary: {
    totalChangedFiles: number;
    totalChangedSymbols: number;
    highImpactCount: number;
    mediumImpactCount: number;
    needsInspectionCount: number;
  };
  changedSymbols: IndexedSymbol[];
  findings: ImpactFinding[];
  limitations: string[];
}

export interface AssistantCitation {
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName?: string;
  snippet?: string;
}

export interface AssistantQueryRequest {
  repositoryId: string;
  revisionId?: string;
  question: string;
  contextSymbolId?: string;
}

export interface AssistantQueryResponse {
  answer: string;
  citations: AssistantCitation[];
  confidence: ConfidenceCategory;
  caveats?: string[];
}

// ==========================================
// 6. SCAN SNAPSHOTS & REPOSITORY INTELLIGENCE
// ==========================================

export interface WorkspacePackageInfo {
  name: string;
  version?: string;
  directory: string;
  entryPoint: string;
  isPrivate?: boolean;
  exports?: Record<string, unknown>;
}

export interface EdgeEvidence {
  specifier: string;
  line: number;
  column?: number;
}

export interface ScanSnapshotSummary {
  totalFiles: number;
  totalSymbols: number;
  totalEdges: number;
  crossPackageEdges: number;
  parseErrors: number;
  languages: Record<string, number>;
}

export interface ScanSnapshot {
  scanId: string;
  repositoryId: string;
  repositoryName: string;
  rootDirectory: string;
  indexedAt: string;
  workingTreeFingerprint: string;
  summary: ScanSnapshotSummary;
  limitations: string[];
}

// ==========================================
// 7. V0.1 / 2.0 UI & ANALYSIS PIPELINE DTOS
// ==========================================

export interface ApiHealth {
  status: string;
  service: string;
  uptimeSeconds: number;
  timestamp: string;
  serverless?: boolean;
}

export interface CodeSymbol {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'variable';
  startLine: number;
  endLine: number;
  isExported?: boolean;
}

export interface CodeImport {
  source: string;
  startLine: number;
  isReExport?: boolean;
  isDynamic?: boolean;
  isTypeOnly?: boolean;
  importedNames?: string[];
  importAliases?: Record<string, string>;
}

export interface SymbolReference {
  sourceSymbol: string;
  targetName: string;
  relationType: 'CALLS' | 'EXTENDS' | 'IMPLEMENTS';
  line: number;
  receiverName?: string;
  receiverType?: string;
}

export interface ResolvedImport extends CodeImport {
  resolvedPath: string | null;
  resolutionMethod?:
    | 'ast_relative'
    | 'monorepo_workspace'
    | 'tsconfig_alias'
    | 'heuristic'
    | 'static_asset'
    | 'external_package'
    | 'unresolved';
}

export interface AnalyzedFile {
  path: string;
  language: string;
  extension: string;
  lineCount?: number;
  contentHash?: string;
  symbols: CodeSymbol[];
  imports: CodeImport[];
  references?: SymbolReference[];
  resolvedImports: ResolvedImport[];
  dependencies: string[];
  parseError?: string;
}

export interface DependencyNode {
  id: string;
  path: string;
  language: string;
  extension: string;
  package?: string;
}

export interface DependencyEdge {
  id: string;
  source: string;
  target: string;
  importSource: string;
  startLine: number;
  relationType: 'IMPORTS' | 'EXPORTS_FROM' | 'DYNAMIC_IMPORT';
  resolutionMethod: 'ast_relative' | 'monorepo_workspace' | 'tsconfig_alias' | 'heuristic';
  confidence: 'observed' | 'likely' | 'uncertain';
  evidence: EdgeEvidence;
  isTypeOnly?: boolean;
  additionalEvidence?: EdgeEvidence[];
}

export interface DependencyGraph {
  nodes: DependencyNode[];
  edges: DependencyEdge[];
}

export interface AnalysisSummary {
  totalFiles: number;
  totalSymbols: number;
  totalEdges: number;
  crossPackageEdges: number;
  parseErrors: number;
  languages: Record<string, number>;
}

export interface RepositoryAnalysis {
  scanId: string;
  repositoryId?: string;
  remoteUrl?: string;
  repository: string;
  totalFiles: number;
  files: AnalyzedFile[];
  graph: DependencyGraph;
  summary: AnalysisSummary;
  truncated?: boolean;
  limitations?: string[];
}

export interface ImpactedFile {
  path: string;
  distance: number;
  relationship: 'direct' | 'transitive';
  dependencyChain: string[];
  importLine: number;
  isTypeOnly?: boolean;
}

export interface ChangeImpactReport {
  repository?: string;
  changedFile: string;
  totalImpactedFiles: number;
  directDependents: number;
  transitiveDependents: number;
  impactedFiles: ImpactedFile[];
}

export interface FileContentResponse {
  repository: string;
  path: string;
  content: string;
  lines: number;
  sizeBytes: number;
  extension: string;
}

export interface SavedImpactReport {
  id: string;
  repositoryId: string;
  repositoryName: string;
  createdAt: string;
  report: ChangeImpactReport;
}

export function isTestFile(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  const base = norm.split('/').pop() ?? norm;
  return (
    /\.(test|spec)\.[^.]+$/i.test(base) ||
    /(^|\/)(__tests__|tests?)(\/|$)/i.test(norm)
  );
}

export function mapCodeSymbolKind(kind: string): SymbolKind {
  switch (kind) {
    case 'function':
      return 'function';
    case 'class':
      return 'class';
    case 'interface':
      return 'interface';
    case 'type':
      return 'type_alias';
    case 'variable':
      return 'variable';
    default:
      return 'function';
  }
}

export type GitHubRepoUrlValidationResult =
  | {
      ok: true;
      owner: string;
      repo: string;
      canonicalUrl: string;
      sanitizedUrl: string;
    }
  | {
      ok: false;
      error: string;
      statusCode: 400 | 403;
    };

const GITHUB_URL_SEGMENT_REGEX = /^[A-Za-z0-9_.-]+$/;
const GITHUB_URL_DISALLOWED_CHARS_REGEX = /[\0;&|`$(){}<>\n\r\t\\'\s"]/;

/**
 * Validates that a GitHub repository URL strictly matches:
 *   https://github.com/<owner>/<repo>(.git)?
 * Returns a typed result with specific, actionable error messages so client
 * and server validation stay identical without altering accepted URL rules.
 */
export function validateGitHubRepoUrlInput(rawUrl: unknown): GitHubRepoUrlValidationResult {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return {
      ok: false,
      error: 'Enter a GitHub repository URL (for example, https://github.com/vitejs/vite).',
      statusCode: 400,
    };
  }

  const trimmed = rawUrl.trim();
  if (GITHUB_URL_DISALLOWED_CHARS_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Repository URL contains disallowed characters. Example: https://github.com/vitejs/vite',
      statusCode: 400,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Invalid URL format. Expected https://github.com/<owner>/<repo>, for example https://github.com/vitejs/vite.',
      statusCode: 400,
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Only https:// GitHub repository URLs are allowed (for example, https://github.com/vitejs/vite).',
      statusCode: 403,
    };
  }

  if (parsed.username || parsed.password || parsed.port) {
    return {
      ok: false,
      error: 'Repository URL must not contain credentials or a custom port. Example: https://github.com/vitejs/vite',
      statusCode: 400,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'github.com') {
    if (hostname === 'www.github.com') {
      return {
        ok: false,
        error: 'Use https://github.com/... without "www." (for example, https://github.com/vitejs/vite).',
        statusCode: 403,
      };
    }
    return {
      ok: false,
      error: 'Only github.com repositories are allowed; local, private, and external hosts are blocked. Example: https://github.com/vitejs/vite',
      statusCode: 403,
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      error: 'Repository URL must not contain query parameters or fragments. Example: https://github.com/vitejs/vite',
      statusCode: 400,
    };
  }

  const pathname = parsed.pathname.replace(/^\/+/, '');
  const segments = pathname.split('/');
  if (segments.length !== 2) {
    if (segments.length === 1) {
      return {
        ok: false,
        error: 'This looks like a GitHub profile URL (missing the repository name). Use https://github.com/<owner>/<repo>, for example https://github.com/vitejs/vite.',
        statusCode: 400,
      };
    }
    if (segments.length === 3 && segments[2] === '') {
      return {
        ok: false,
        error: 'Remove the trailing slash from the repository URL. Use https://github.com/<owner>/<repo>, for example https://github.com/vitejs/vite.',
        statusCode: 400,
      };
    }
    if (segments.length >= 3 && (segments[2] === 'tree' || segments[2] === 'blob')) {
      return {
        ok: false,
        error: `This looks like a branch or file link (/${segments[2]}/...). Clone the repository root instead: https://github.com/<owner>/<repo>, for example https://github.com/vitejs/vite.`,
        statusCode: 400,
      };
    }
    return {
      ok: false,
      error: 'URL has an extra trailing path after <owner>/<repo>. Use https://github.com/<owner>/<repo>, for example https://github.com/vitejs/vite.',
      statusCode: 400,
    };
  }

  const [owner, rawRepo] = segments;
  const repo = rawRepo.endsWith('.git') ? rawRepo.slice(0, -4) : rawRepo;
  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !GITHUB_URL_SEGMENT_REGEX.test(owner) ||
    !GITHUB_URL_SEGMENT_REGEX.test(repo)
  ) {
    return {
      ok: false,
      error: 'Invalid GitHub owner or repository name. Expected https://github.com/<owner>/<repo>, for example https://github.com/vitejs/vite.',
      statusCode: 400,
    };
  }

  return {
    ok: true,
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
    sanitizedUrl: `https://github.com/${owner}/${repo}.git`,
  };
}
