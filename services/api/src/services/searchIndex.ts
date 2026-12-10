import path from 'node:path';
import { readFile } from 'node:fs/promises';
import {
  mapCodeSymbolKind,
  type AnalyzedFile,
  type AssistantCitation,
  type CodeSymbol,
  type SearchResultItem,
} from '@repograph/shared-types';
import { isPathInside } from './workspaceResolver.js';

interface IndexedFileEntry {
  path: string;
  content: string;
  symbols: Array<{
    symbol: CodeSymbol;
    nameLower: string;
  }>;
}

interface StoredSearchIndex {
  entries: IndexedFileEntry[];
  tokenPostings: Map<string, Set<number>>;
}

function tokenizeForIndex(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
}

const DEFAULT_MAX_INDEXES = 20;

class InMemorySearchIndexStore {
  private readonly indexes = new Map<string, StoredSearchIndex>();
  private readonly maxIndexes: number;

  constructor(maxIndexes: number = DEFAULT_MAX_INDEXES) {
    this.maxIndexes = maxIndexes;
  }

  public has(scanId: string): boolean {
    return this.indexes.has(scanId);
  }

  public set(
    scanId: string,
    files: Array<{ path: string; content: string; symbols: CodeSymbol[] }>
  ): void {
    if (this.indexes.has(scanId)) {
      this.indexes.delete(scanId);
    }

    const tokenPostings = new Map<string, Set<number>>();
    const entries: IndexedFileEntry[] = files.map((file, idx) => {
      const entry: IndexedFileEntry = {
        path: file.path,
        content: file.content,
        symbols: file.symbols.map((symbol) => ({
          symbol,
          nameLower: symbol.name.toLowerCase(),
        })),
      };

      const tokens = new Set<string>([
        ...tokenizeForIndex(file.path),
        ...tokenizeForIndex(file.content),
      ]);
      for (const sym of file.symbols) {
        for (const tok of tokenizeForIndex(sym.name)) {
          tokens.add(tok);
        }
      }
      for (const tok of tokens) {
        let posting = tokenPostings.get(tok);
        if (!posting) {
          posting = new Set<number>();
          tokenPostings.set(tok, posting);
        }
        posting.add(idx);
      }

      return entry;
    });

    this.indexes.set(scanId, { entries, tokenPostings });

    while (this.indexes.size > this.maxIndexes) {
      const oldestKey = this.indexes.keys().next().value;
      if (!oldestKey) break;
      this.indexes.delete(oldestKey);
    }
  }

  private getCandidateEntries(
    stored: StoredSearchIndex,
    queryTokens: string[]
  ): IndexedFileEntry[] {
    if (queryTokens.length === 0) {
      return stored.entries;
    }
    const candidateIndices = new Set<number>();
    for (const tok of queryTokens) {
      const exact = stored.tokenPostings.get(tok);
      if (exact) {
        for (const idx of exact) candidateIndices.add(idx);
      }
      // Also match prefix/substring tokens in the postings keys for partial identifier search
      if (tok.length >= 3) {
        for (const [key, posting] of stored.tokenPostings.entries()) {
          if (key.includes(tok)) {
            for (const idx of posting) candidateIndices.add(idx);
          }
        }
      }
    }
    return Array.from(candidateIndices).map((idx) => stored.entries[idx]);
  }

  public search(
    scanId: string,
    rawQuery: string,
    limit = 50
  ): { results: SearchResultItem[]; totalMatches: number } {
    const stored = this.indexes.get(scanId);
    if (!stored) {
      return { results: [], totalMatches: 0 };
    }

    // Refresh LRU recency
    this.indexes.delete(scanId);
    this.indexes.set(scanId, stored);

    const query = rawQuery.trim().toLowerCase();
    const candidateEntries = query
      ? this.getCandidateEntries(stored, tokenizeForIndex(query))
      : stored.entries;
    const results: SearchResultItem[] = [];

    for (const entry of candidateEntries) {
      let cachedLines: string[] | null = null;
      const getLines = (): string[] => {
        if (!cachedLines) {
          cachedLines = entry.content.split(/\r?\n/);
        }
        return cachedLines;
      };

      for (const { symbol: sym, nameLower } of entry.symbols) {
        let matchScore = 0;
        let matchReason = '';

        if (!query) {
          matchScore = 0.5;
          matchReason = 'Symbol declaration';
        } else if (nameLower === query) {
          matchScore = 1.0;
          matchReason = `Exact identifier match for "${sym.name}"`;
        } else if (nameLower.includes(query)) {
          matchScore = 0.85;
          matchReason = `Symbol name contains "${query}"`;
        }

        if (matchScore > 0) {
          const lines = getLines();
          const start = Math.max(0, sym.startLine - 1);
          const end = Math.min(lines.length, sym.endLine);
          const snippet = lines.slice(start, end).join('\n');

          results.push({
            symbolId: `sym:${entry.path}:${sym.name}:${sym.kind}:${sym.startLine}`,
            fileId: entry.path,
            filePath: entry.path,
            symbolName: sym.name,
            symbolKind: mapCodeSymbolKind(sym.kind),
            lineSpan: { start: sym.startLine, end: sym.endLine },
            snippet: snippet || `${sym.kind} ${sym.name}`,
            score: matchScore,
            matchReason,
          });
        }
      }

      if (query) {
        const pathMatches = entry.path.toLowerCase().includes(query);
        const lines = getLines();
        let matchingLine = 1;
        let contentMatches = false;

        if (query.includes('\n')) {
          contentMatches = entry.content.toLowerCase().includes(query);
        } else {
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i].toLowerCase().includes(query)) {
              contentMatches = true;
              matchingLine = i + 1;
              break;
            }
          }
        }

        if (pathMatches || contentMatches) {
          const start = Math.max(0, matchingLine - 2);
          const end = Math.min(lines.length, matchingLine + 2);
          const snippet = lines.slice(start, end).join('\n');

          results.push({
            fileId: entry.path,
            filePath: entry.path,
            lineSpan: { start: matchingLine, end: matchingLine },
            snippet,
            score: pathMatches ? 0.75 : 0.6,
            matchReason: pathMatches
              ? `File path matches "${query}"`
              : `Text occurrence at line ${matchingLine}`,
          });
        }
      }
    }

    results.sort((a, b) => b.score - a.score);
    return {
      results: results.slice(0, limit),
      totalMatches: results.length,
    };
  }

  public queryCitations(
    scanId: string,
    keywordList: string[]
  ): { citations: AssistantCitation[]; matchedSymbols: string[] } {
    const stored = this.indexes.get(scanId);
    if (!stored) {
      return { citations: [], matchedSymbols: [] };
    }

    const candidateEntries = this.getCandidateEntries(stored, keywordList);
    const scoredCitations: Array<{ citation: AssistantCitation; score: number }> = [];
    const matchedSymbols: string[] = [];

    for (const entry of candidateEntries) {
      let cachedLines: string[] | null = null;
      const getLines = (): string[] => {
        if (!cachedLines) {
          cachedLines = entry.content.split(/\r?\n/);
        }
        return cachedLines;
      };

      for (const { symbol: sym, nameLower } of entry.symbols) {
        let symScore = 0;
        for (const kw of keywordList) {
          if (nameLower === kw) symScore += 3;
          else if (nameLower.includes(kw)) symScore += 2;
        }

        if (symScore > 0) {
          matchedSymbols.push(sym.name);
          const lines = getLines();
          const start = Math.max(0, sym.startLine - 1);
          const end = Math.min(lines.length, sym.endLine);
          const snippet = lines.slice(start, end).slice(0, 5).join('\n');

          scoredCitations.push({
            score: symScore,
            citation: {
              filePath: entry.path,
              startLine: sym.startLine,
              endLine: sym.endLine,
              symbolName: sym.name,
              snippet,
            },
          });
        }
      }

      let pathScore = 0;
      const pathLower = entry.path.toLowerCase();
      for (const kw of keywordList) {
        if (pathLower.includes(kw)) pathScore += 1;
      }
      if (pathScore > 0) {
        const lines = getLines();
        scoredCitations.push({
          score: pathScore,
          citation: {
            filePath: entry.path,
            startLine: 1,
            endLine: Math.min(10, lines.length),
            snippet: lines.slice(0, 5).join('\n'),
          },
        });
      }
    }

    scoredCitations.sort((a, b) => b.score - a.score);
    return {
      citations: scoredCitations.slice(0, 5).map((s) => s.citation),
      matchedSymbols,
    };
  }

  public clear(): void {
    this.indexes.clear();
  }
}

export const searchIndex = new InMemorySearchIndexStore();

export async function ensureSearchIndex(
  rootDirectory: string,
  scanId: string,
  files: AnalyzedFile[]
): Promise<void> {
  if (searchIndex.has(scanId)) {
    return;
  }

  const indexedFiles = await Promise.all(
    files.map(async (file) => {
      const fullPath = path.resolve(rootDirectory, file.path);
      if (!isPathInside(rootDirectory, fullPath)) {
        return { path: file.path, content: '', symbols: file.symbols };
      }
      try {
        const content = await readFile(fullPath, 'utf8');
        return { path: file.path, content, symbols: file.symbols };
      } catch {
        return { path: file.path, content: '', symbols: file.symbols };
      }
    })
  );

  searchIndex.set(scanId, indexedFiles);
}
