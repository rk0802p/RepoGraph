import path from "node:path";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
const MAX_IMPACT_REPORT_REPOS = 500;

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

export interface AnalysisStoreOptions {
  maxSnapshots?: number;
  persistDir?: string;
}

class InMemoryAnalysisStore implements AnalysisStore {
  private records = new Map<string, StoredScanRecord>();
  private latestByRepo = new Map<string, string>();
  private byFingerprint = new Map<string, string>();
  private impactReports = new Map<string, SavedImpactReport[]>();
  private readonly maxSnapshots: number;
  private readonly persistDir?: string;

  constructor(options: number | AnalysisStoreOptions = DEFAULT_MAX_SNAPSHOTS) {
    if (typeof options === "number") {
      this.maxSnapshots = options;
    } else {
      this.maxSnapshots = options.maxSnapshots ?? DEFAULT_MAX_SNAPSHOTS;
      this.persistDir = options.persistDir;
    }

    if (this.persistDir) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.persistDir || !existsSync(this.persistDir)) {
      return;
    }

    try {
      const entries = readdirSync(this.persistDir);
      const loadedRecords: StoredScanRecord[] = [];

      for (const name of entries) {
        if (name.startsWith("snapshot-") && name.endsWith(".json")) {
          try {
            const raw = readFileSync(path.join(this.persistDir, name), "utf8");
            const parsed = JSON.parse(raw) as StoredScanRecord;
            if (parsed && typeof parsed.scanId === "string") {
              loadedRecords.push(parsed);
            }
          } catch {
            // Ignore corrupt snapshot file
          }
        }
      }

      loadedRecords.sort((a, b) => a.indexedAt.localeCompare(b.indexedAt));
      for (const rec of loadedRecords) {
        this.indexRecord(rec);
      }
      this.evictIfNeeded();

      const reportsPath = path.join(this.persistDir, "impact-reports.json");
      if (existsSync(reportsPath)) {
        const rawReports = readFileSync(reportsPath, "utf8");
        const parsedReports = JSON.parse(rawReports) as Record<
          string,
          SavedImpactReport[]
        >;
        for (const [key, list] of Object.entries(parsedReports)) {
          if (Array.isArray(list)) {
            this.impactReports.set(key, list);
          }
        }
      }
    } catch {
      // Ignore disk load failure
    }
  }

  private indexRecord(record: StoredScanRecord): void {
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
  }

  private persistRecord(record: StoredScanRecord): void {
    if (!this.persistDir) return;
    try {
      mkdirSync(this.persistDir, { recursive: true });
      const safeId = record.scanId.replace(/[^A-Za-z0-9_.-]/g, "_");
      writeFileSync(
        path.join(this.persistDir, `snapshot-${safeId}.json`),
        JSON.stringify(record),
        "utf8"
      );
    } catch {
      // Ignore write error
    }
  }

  private removePersistedRecord(scanId: string): void {
    if (!this.persistDir) return;
    try {
      const safeId = scanId.replace(/[^A-Za-z0-9_.-]/g, "_");
      rmSync(path.join(this.persistDir, `snapshot-${safeId}.json`), {
        force: true,
      });
    } catch {
      // Ignore delete error
    }
  }

  private persistImpactReports(): void {
    if (!this.persistDir) return;
    try {
      mkdirSync(this.persistDir, { recursive: true });
      const serialized: Record<string, SavedImpactReport[]> = {};
      for (const [k, v] of this.impactReports.entries()) {
        serialized[k] = v;
      }
      writeFileSync(
        path.join(this.persistDir, "impact-reports.json"),
        JSON.stringify(serialized),
        "utf8"
      );
    } catch {
      // Ignore write error
    }
  }

  /**
   * Saves a new scan snapshot record with bounded LRU eviction.
   */
  public save(record: StoredScanRecord): void {
    this.indexRecord(record);
    this.persistRecord(record);
    this.evictIfNeeded();
  }

  private evictIfNeeded(): void {
    while (this.records.size > this.maxSnapshots) {
      const oldestKey = this.records.keys().next().value;
      if (!oldestKey) break;
      const oldestRecord = this.records.get(oldestKey);
      this.records.delete(oldestKey);
      this.removePersistedRecord(oldestKey);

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
    if (!this.impactReports.has(key) && this.impactReports.size >= MAX_IMPACT_REPORT_REPOS) {
      const oldestKey = this.impactReports.keys().next().value;
      if (oldestKey !== undefined) {
        this.impactReports.delete(oldestKey);
      }
    }
    const existing = this.impactReports.get(key) ?? [];
    this.impactReports.delete(key);
    this.impactReports.set(key, [report, ...existing].slice(0, 50));
    this.persistImpactReports();
  }

  public listImpactReports(repositoryId: string): SavedImpactReport[] {
    return this.impactReports.get(repositoryId.toLowerCase()) ?? [];
  }

  /**
   * Clears all snapshots and reports (useful for test resets).
   */
  public clear(): void {
    for (const scanId of this.records.keys()) {
      this.removePersistedRecord(scanId);
    }
    this.records.clear();
    this.latestByRepo.clear();
    this.byFingerprint.clear();
    this.impactReports.clear();
    if (this.persistDir) {
      try {
        rmSync(path.join(this.persistDir, "impact-reports.json"), { force: true });
      } catch {
        // Ignore delete error
      }
    }
  }
}

export function createAnalysisStore(
  options: AnalysisStoreOptions = {}
): AnalysisStore {
  return new InMemoryAnalysisStore(options);
}

export const snapshotStore: AnalysisStore = new InMemoryAnalysisStore({
  persistDir: process.env.REPOGRAPH_CACHE_DIR?.trim() || undefined,
});
