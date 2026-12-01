import path from "node:path";
import type {
  ScanSnapshot,
  DependencyGraph,
  AnalyzedFile,
  SavedImpactReport,
} from "@repograph/shared-types";

export interface StoredScanRecord extends ScanSnapshot {
  graph: DependencyGraph;
  files: AnalyzedFile[];
}

export interface AnalysisStore {
  save(record: StoredScanRecord): void;
  getById(scanId: string): StoredScanRecord | undefined;
  getLatest(repositoryIdentifier: string): StoredScanRecord | undefined;
  getByFingerprint(
    rootDirectory: string,
    workingTreeFingerprint: string
  ): StoredScanRecord | undefined;
  list(repositoryIdentifier?: string): ScanSnapshot[];
  saveImpactReport(report: SavedImpactReport): void;
  listImpactReports(repositoryId: string): SavedImpactReport[];
  clear(): void;
}

const DEFAULT_MAX_SNAPSHOTS = 20;

function normalizeRootKey(rootDirectory: string): string {
  const resolved = path.resolve(rootDirectory);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function makeFingerprintKey(
  rootDirectory: string,
  workingTreeFingerprint: string
): string {
  return `${normalizeRootKey(rootDirectory)}::${workingTreeFingerprint}`;
}

class InMemoryAnalysisStore implements AnalysisStore {
  private records = new Map<string, StoredScanRecord>();
  private latestByRepo = new Map<string, string>();
  private byFingerprint = new Map<string, string>();
  private impactReports = new Map<string, SavedImpactReport[]>();
  private readonly maxSnapshots: number;

  constructor(maxSnapshots: number = DEFAULT_MAX_SNAPSHOTS) {
    this.maxSnapshots = maxSnapshots;
  }

  /**
   * Saves a new scan snapshot record with bounded LRU eviction.
   */
  public save(record: StoredScanRecord): void {
    // Re-insert to refresh LRU recency
    if (this.records.has(record.scanId)) {
      this.records.delete(record.scanId);
    }
    this.records.set(record.scanId, record);

    this.latestByRepo.set(record.repositoryName.toLowerCase(), record.scanId);
    this.latestByRepo.set(record.repositoryId.toLowerCase(), record.scanId);
    this.byFingerprint.set(
      makeFingerprintKey(record.rootDirectory, record.workingTreeFingerprint),
      record.scanId
    );

    this.evictIfNeeded();
  }

  private evictIfNeeded(): void {
    while (this.records.size > this.maxSnapshots) {
      const oldestKey = this.records.keys().next().value;
      if (!oldestKey) break;
      const oldestRecord = this.records.get(oldestKey);
      this.records.delete(oldestKey);

      if (oldestRecord) {
        const fpKey = makeFingerprintKey(
          oldestRecord.rootDirectory,
          oldestRecord.workingTreeFingerprint
        );
        if (this.byFingerprint.get(fpKey) === oldestKey) {
          this.byFingerprint.delete(fpKey);
        }
        const nameKey = oldestRecord.repositoryName.toLowerCase();
        if (this.latestByRepo.get(nameKey) === oldestKey) {
          this.latestByRepo.delete(nameKey);
        }
        const idKey = oldestRecord.repositoryId.toLowerCase();
        if (this.latestByRepo.get(idKey) === oldestKey) {
          this.latestByRepo.delete(idKey);
        }
      }
    }
  }

  /**
   * Retrieves a snapshot record by unique scan ID and refreshes LRU position.
   */
  public getById(scanId: string): StoredScanRecord | undefined {
    const record = this.records.get(scanId);
    if (!record) return undefined;
    this.records.delete(scanId);
    this.records.set(scanId, record);
    return record;
  }

  /**
   * Retrieves the latest snapshot for a repository name or ID.
   */
  public getLatest(repositoryIdentifier: string): StoredScanRecord | undefined {
    const scanId = this.latestByRepo.get(repositoryIdentifier.toLowerCase());
    if (!scanId) return undefined;
    return this.getById(scanId);
  }

  /**
   * Retrieves a cached snapshot matching (resolvedRootPath, workingTreeFingerprint).
   */
  public getByFingerprint(
    rootDirectory: string,
    workingTreeFingerprint: string
  ): StoredScanRecord | undefined {
    const scanId = this.byFingerprint.get(
      makeFingerprintKey(rootDirectory, workingTreeFingerprint)
    );
    if (!scanId) return undefined;
    return this.getById(scanId);
  }

  /**
   * Lists all stored snapshot summaries, optionally filtered by repository.
   */
  public list(repositoryIdentifier?: string): ScanSnapshot[] {
    const all = Array.from(this.records.values()).map(
      ({ graph: _g, files: _f, ...snapshot }) => snapshot
    );

    if (!repositoryIdentifier) {
      return all;
    }

    const norm = repositoryIdentifier.toLowerCase();
    return all.filter(
      (s) =>
        s.repositoryName.toLowerCase() === norm ||
        s.repositoryId.toLowerCase() === norm
    );
  }

  public saveImpactReport(report: SavedImpactReport): void {
    const key = report.repositoryId.toLowerCase();
    const existing = this.impactReports.get(key) ?? [];
    this.impactReports.set(key, [report, ...existing].slice(0, 50));
  }

  public listImpactReports(repositoryId: string): SavedImpactReport[] {
    return this.impactReports.get(repositoryId.toLowerCase()) ?? [];
  }

  /**
   * Clears all snapshots and reports (useful for test resets).
   */
  public clear(): void {
    this.records.clear();
    this.latestByRepo.clear();
    this.byFingerprint.clear();
    this.impactReports.clear();
  }
}

export const snapshotStore: AnalysisStore = new InMemoryAnalysisStore();
