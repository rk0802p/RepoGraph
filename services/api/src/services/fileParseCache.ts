import type { ParsedCode } from './codeParser.js';

export interface CachedFileParse {
  contentHash: string;
  lineCount: number;
  parsed: ParsedCode;
}

const DEFAULT_MAX_FILE_CACHE_ENTRIES = 20_000;

class InMemoryFileParseCache {
  private readonly entries = new Map<string, CachedFileParse>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = DEFAULT_MAX_FILE_CACHE_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  private makeKey(filePath: string, extension: string, contentHash: string): string {
    return `${filePath}::${extension}::${contentHash}`;
  }

  public get(
    filePath: string,
    extension: string,
    contentHash: string
  ): CachedFileParse | undefined {
    const key = this.makeKey(filePath, extension, contentHash);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  public set(
    filePath: string,
    extension: string,
    entry: CachedFileParse
  ): void {
    const key = this.makeKey(filePath, extension, entry.contentHash);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, entry);

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
  }

  public size(): number {
    return this.entries.size;
  }

  public clear(): void {
    this.entries.clear();
  }
}

export const fileParseCache = new InMemoryFileParseCache();
