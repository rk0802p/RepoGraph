import {
  mapCodeSymbolKind,
  type AssistantCitation,
  type CodeSymbol,
  type SearchResultItem,
} from '@repograph/shared-types';

interface IndexedFileEntry {
  path: string;
  contentLower: string;
  lines: string[];
  symbols: Array<{
    symbol: CodeSymbol;
    nameLower: string;
  }>;
}

const DEFAULT_MAX_INDEXES = 20;

class InMemorySearchIndexStore {
  private readonly indexes = new Map<string, IndexedFileEntry[]>();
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

    const entries: IndexedFileEntry[] = files.map((file) => ({
      path: file.path,
      contentLower: file.content.toLowerCase(),
      lines: file.content.split(/\r?\n/),
      symbols: file.symbols.map((symbol) => ({
        symbol,
        nameLower: symbol.name.toLowerCase(),
      })),
    }));

    this.indexes.set(scanId, entries);

    while (this.indexes.size > this.maxIndexes) {
      const oldestKey = this.indexes.keys().next().value;
      if (!oldestKey) break;
      this.indexes.delete(oldestKey);
    }
  }

  public search(
    scanId: string,
    rawQuery: string,
    limit = 50
  ): { results: SearchResultItem[]; totalMatches: number } {
    const entries = this.indexes.get(scanId);
    if (!entries) {
      return { results: [], totalMatches: 0 };
    }

    // Refresh LRU recency
    this.indexes.delete(scanId);
    this.indexes.set(scanId, entries);

    const query = rawQuery.trim().toLowerCase();
    const results: SearchResultItem[] = [];

    for (const entry of entries) {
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
          const start = Math.max(0, sym.startLine - 1);
          const end = Math.min(entry.lines.length, sym.endLine);
          const snippet = entry.lines.slice(start, end).join('\n');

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
        const contentMatches = entry.contentLower.includes(query);

        if (pathMatches || contentMatches) {
          let matchingLine = 1;
          if (contentMatches) {
            for (let i = 0; i < entry.lines.length; i += 1) {
              if (entry.lines[i].toLowerCase().includes(query)) {
                matchingLine = i + 1;
                break;
              }
            }
          }

          const start = Math.max(0, matchingLine - 2);
          const end = Math.min(entry.lines.length, matchingLine + 2);
          const snippet = entry.lines.slice(start, end).join('\n');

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
    const entries = this.indexes.get(scanId);
    if (!entries) {
      return { citations: [], matchedSymbols: [] };
    }

    const scoredCitations: Array<{ citation: AssistantCitation; score: number }> = [];
    const matchedSymbols: string[] = [];

    for (const entry of entries) {
      for (const { symbol: sym, nameLower } of entry.symbols) {
        let symScore = 0;
        for (const kw of keywordList) {
          if (nameLower === kw) symScore += 3;
          else if (nameLower.includes(kw)) symScore += 2;
        }

        if (symScore > 0) {
          matchedSymbols.push(sym.name);
          const start = Math.max(0, sym.startLine - 1);
          const end = Math.min(entry.lines.length, sym.endLine);
          const snippet = entry.lines.slice(start, end).slice(0, 5).join('\n');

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
        scoredCitations.push({
          score: pathScore,
          citation: {
            filePath: entry.path,
            startLine: 1,
            endLine: Math.min(10, entry.lines.length),
            snippet: entry.lines.slice(0, 5).join('\n'),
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
