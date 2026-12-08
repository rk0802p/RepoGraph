import { Router, Request, Response } from 'express';
import {
  isTestFile,
  mapCodeSymbolKind,
  type ConfidenceCategory,
  type GraphNeighborhood,
  type IndexedSymbol,
  type GraphEdge,
  type ResolutionMethod,
} from '@repograph/shared-types';
import { resolveRepositoryByParam } from '../services/workspaceResolver.js';
import { getOrAnalyzeRepository } from '../services/repositoryAnalyzer.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';

export const graphRouter = Router();

const graphLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'graph',
});

// GET /api/repositories/:id/graph
graphRouter.get('/:id/graph', graphLimiter, async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);

    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const requestedSymbolId = (req.query.symbolId as string) || '';
    const depth = Math.max(1, Math.min(5, Number(req.query.depth) || 2));

    // Analyze repository with real Tree-sitter parser (using fingerprint cache when available)
    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository, {
      workspacePackages: resolved.workspacePackages,
      commitSha: resolved.commitSha,
      branch: resolved.branch,
    });
    const depGraph = analysis.graph;

    const allSymbols: IndexedSymbol[] = [];
    const allEdges: GraphEdge[] = [];
    const symbolsByFileAndName = new Map<string, Map<string, IndexedSymbol>>();

    // Map analyzed files and AST symbols to IndexedSymbol models
    for (const file of analysis.files) {
      const isTest = isTestFile(file.path);
      const fileSymbolId = `file:${file.path}`;
      const fileSymMap = new Map<string, IndexedSymbol>();
      symbolsByFileAndName.set(file.path, fileSymMap);

      const fileEndLine =
        file.lineCount ??
        Math.max(1, ...file.symbols.map((s) => s.endLine));

      allSymbols.push({
        id: fileSymbolId,
        fileId: file.path,
        revisionId: 'HEAD',
        name: file.path.split('/').pop() || file.path,
        qualifiedName: file.path,
        kind: isTest ? 'test_suite' : 'module',
        span: { startLine: 1, startColumn: 0, endLine: fileEndLine, endColumn: 0 },
        isExported: true,
      });

      for (const sym of file.symbols) {
        const symId = `sym:${file.path}:${sym.name}:${sym.kind}:${sym.startLine}`;
        const indexedSym: IndexedSymbol = {
          id: symId,
          fileId: file.path,
          revisionId: 'HEAD',
          name: sym.name,
          qualifiedName: `${file.path}::${sym.name}`,
          kind: mapCodeSymbolKind(sym.kind),
          span: {
            startLine: sym.startLine,
            startColumn: 0,
            endLine: sym.endLine,
            endColumn: 0,
          },
          signature: `${sym.kind} ${sym.name}`,
          isExported: sym.isExported ?? false,
          parentSymbolId: fileSymbolId,
        };
        allSymbols.push(indexedSym);
        if (!fileSymMap.has(sym.name)) {
          fileSymMap.set(sym.name, indexedSym);
        }

        // Edge between file and its declared symbol
        allEdges.push({
          id: `edge:def:${fileSymbolId}:${symId}`,
          revisionId: 'HEAD',
          sourceId: fileSymbolId,
          targetId: symId,
          relationType: 'DEFINES',
          resolutionMethod: 'ast_syntax',
          confidence: 'observed',
        });
      }
    }

    // Resolve symbol-level CALLS, EXTENDS, IMPLEMENTS edges (with aliases, barrel re-exports, and obj.method())
    const symbolEdges = resolveSymbolEdgesForGraph(analysis.files, symbolsByFileAndName);
    allEdges.push(...symbolEdges);

    // Map resolved imports to GraphEdges
    for (const edge of depGraph.edges) {
      const isTest = isTestFile(edge.source);
      allEdges.push({
        id: `edge:${edge.source}:${edge.target}:${edge.startLine}`,
        revisionId: 'HEAD',
        sourceId: `file:${edge.source}`,
        targetId: `file:${edge.target}`,
        relationType: isTest ? 'TESTS' : 'IMPORTS',
        resolutionMethod: 'import_table',
        confidence: 'observed',
        sourceSpan: {
          startLine: edge.startLine,
          startColumn: 0,
          endLine: edge.startLine,
          endColumn: 0,
        },
        rationale: `Imported via "${edge.importSource}" at line ${edge.startLine}`,
      });
    }

    // Determine root node for neighborhood extraction
    const rootSymbol = requestedSymbolId
      ? allSymbols.find((s) => s.id === requestedSymbolId || s.name === requestedSymbolId)
      : allSymbols[0];

    if (requestedSymbolId && !rootSymbol) {
      res.status(404).json({
        error: `Symbol "${requestedSymbolId}" was not found in repository graph.`,
      });
      return;
    }

    if (!rootSymbol) {
      res.status(200).json({
        rootSymbolId: '',
        depth,
        nodes: [],
        edges: [],
        metadata: { truncated: false, totalConnected: 0 },
      });
      return;
    }

    // Build undirected adjacency map in O(E) for O(V + E) BFS traversal
    const adjacency = new Map<string, string[]>();
    for (const edge of allEdges) {
      const fromSource = adjacency.get(edge.sourceId);
      if (fromSource) {
        fromSource.push(edge.targetId);
      } else {
        adjacency.set(edge.sourceId, [edge.targetId]);
      }

      const fromTarget = adjacency.get(edge.targetId);
      if (fromTarget) {
        fromTarget.push(edge.sourceId);
      } else {
        adjacency.set(edge.targetId, [edge.sourceId]);
      }
    }

    // Perform BFS bounded traversal
    const includedNodeIds = new Set<string>([rootSymbol.id]);
    let currentFrontier = [rootSymbol.id];

    for (let d = 0; d < depth; d++) {
      const nextFrontier: string[] = [];
      for (const nodeId of currentFrontier) {
        const neighbors = adjacency.get(nodeId);
        if (!neighbors) continue;
        for (const neighborId of neighbors) {
          if (!includedNodeIds.has(neighborId)) {
            includedNodeIds.add(neighborId);
            nextFrontier.push(neighborId);
          }
        }
      }
      currentFrontier = nextFrontier;
      if (currentFrontier.length === 0) break;
    }

    const neighborhoodNodes = allSymbols.filter((s) => includedNodeIds.has(s.id));
    const neighborhoodEdges = allEdges.filter(
      (e) => includedNodeIds.has(e.sourceId) && includedNodeIds.has(e.targetId)
    );

    const neighborhood: GraphNeighborhood = {
      rootSymbolId: rootSymbol.id,
      depth,
      nodes: neighborhoodNodes,
      edges: neighborhoodEdges,
      metadata: {
        truncated: neighborhoodNodes.length < allSymbols.length,
        totalConnected: neighborhoodNodes.length,
      },
    };

    res.status(200).json(neighborhood);
  } catch (error) {
    console.error('Failed to construct graph neighborhood:', error);
    res.status(500).json({ error: 'Failed to retrieve graph neighborhood' });
  }
});

export function resolveSymbolEdgesForGraph(
  files: Array<{
    path: string;
    references?: Array<{
      sourceSymbol: string;
      targetName: string;
      relationType: 'CALLS' | 'EXTENDS' | 'IMPLEMENTS';
      line: number;
      receiverName?: string;
      receiverType?: string;
    }>;
    resolvedImports: Array<{
      resolvedPath: string | null;
      isReExport?: boolean;
      importedNames?: string[];
      importAliases?: Record<string, string>;
    }>;
  }>,
  symbolsByFileAndName: Map<string, Map<string, IndexedSymbol>>
): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const fileByPath = new Map(files.map((f) => [f.path, f]));

  type ResolvedExportMatch = {
    symbol: IndexedSymbol;
    isAmbiguous: boolean;
  };

  const resolveExportedSymbol = (
    targetFilePath: string,
    exportName: string,
    visited: Set<string> = new Set(),
    depth: number = 0
  ): ResolvedExportMatch | undefined => {
    if (depth > 8) return undefined;
    const visitKey = `${targetFilePath}:${exportName}`;
    if (visited.has(visitKey)) return undefined;
    visited.add(visitKey);

    const direct = symbolsByFileAndName.get(targetFilePath)?.get(exportName);
    if (direct && direct.isExported) {
      return { symbol: direct, isAmbiguous: false };
    }

    const targetFile = fileByPath.get(targetFilePath);
    if (!targetFile) return undefined;

    const namedMatches = new Map<string, ResolvedExportMatch>();
    const wildcardReExports: typeof targetFile.resolvedImports = [];

    for (const imp of targetFile.resolvedImports) {
      if (!imp.isReExport || !imp.resolvedPath) continue;
      if (imp.importedNames && imp.importedNames.length > 0) {
        if (!imp.importedNames.includes(exportName)) continue;
        const nextName = imp.importAliases?.[exportName] ?? exportName;
        const reExported = resolveExportedSymbol(
          imp.resolvedPath,
          nextName,
          new Set(visited),
          depth + 1
        );
        if (reExported && !namedMatches.has(reExported.symbol.id)) {
          namedMatches.set(reExported.symbol.id, reExported);
        }
      } else {
        wildcardReExports.push(imp);
      }
    }

    if (namedMatches.size > 0) {
      const matches = Array.from(namedMatches.values());
      return {
        symbol: matches[0].symbol,
        isAmbiguous: matches.length > 1 || matches[0].isAmbiguous,
      };
    }

    const wildcardMatches = new Map<string, ResolvedExportMatch>();
    for (const imp of wildcardReExports) {
      if (!imp.resolvedPath) continue;
      const reExported = resolveExportedSymbol(
        imp.resolvedPath,
        exportName,
        new Set(visited),
        depth + 1
      );
      if (reExported && !wildcardMatches.has(reExported.symbol.id)) {
        wildcardMatches.set(reExported.symbol.id, reExported);
      }
    }

    if (wildcardMatches.size > 0) {
      const matches = Array.from(wildcardMatches.values());
      return {
        symbol: matches[0].symbol,
        isAmbiguous: matches.length > 1 || matches[0].isAmbiguous,
      };
    }

    return undefined;
  };

  const isBoundLocalImport = (
    imp: { importedNames?: string[]; importAliases?: Record<string, string> },
    localName: string
  ): boolean => {
    if (!imp.importedNames || imp.importedNames.length === 0) return false;
    if (!imp.importedNames.includes(localName)) return false;
    if (!imp.importAliases) return true;
    if (Object.prototype.hasOwnProperty.call(imp.importAliases, localName)) {
      return true;
    }
    const aliasTargets = Object.values(imp.importAliases);
    if (!aliasTargets.includes(localName)) return true;
    const occurrences = imp.importedNames.filter((n) => n === localName).length;
    const targetCount = aliasTargets.filter((v) => v === localName).length;
    return occurrences > targetCount;
  };

  type CandidateEdgeMatch = {
    symbol: IndexedSymbol;
    confidence: ConfidenceCategory;
    resolutionMethod: ResolutionMethod;
    isExplicit: boolean;
  };

  const seenSymbolEdges = new Set<string>();
  for (const file of files) {
    if (!file.references || file.references.length === 0) continue;
    const sourceFileSyms = symbolsByFileAndName.get(file.path);
    if (!sourceFileSyms) continue;

    for (const ref of file.references) {
      const sourceSym = sourceFileSyms.get(ref.sourceSymbol);
      if (!sourceSym) continue;

      const candidates = new Map<string, CandidateEdgeMatch>();
      const addCandidate = (candidate: CandidateEdgeMatch) => {
        const existing = candidates.get(candidate.symbol.id);
        if (!existing || (!existing.isExplicit && candidate.isExplicit)) {
          candidates.set(candidate.symbol.id, candidate);
        }
      };

      if (ref.receiverType) {
        const localMethod = sourceFileSyms.get(`${ref.receiverType}.${ref.targetName}`);
        if (localMethod) {
          addCandidate({
            symbol: localMethod,
            confidence: 'observed',
            resolutionMethod: 'ast_syntax',
            isExplicit: true,
          });
        } else {
          for (const imp of file.resolvedImports) {
            if (!imp.resolvedPath || imp.isReExport) continue;
            const exportedClass = imp.importAliases?.[ref.receiverType] ?? ref.receiverType;
            if (imp.importedNames && imp.importedNames.length > 0) {
              if (
                isBoundLocalImport(imp, ref.receiverType) ||
                imp.importedNames.includes(exportedClass)
              ) {
                const methodMatch = resolveExportedSymbol(
                  imp.resolvedPath,
                  `${exportedClass}.${ref.targetName}`
                );
                if (methodMatch) {
                  addCandidate({
                    symbol: methodMatch.symbol,
                    confidence: methodMatch.isAmbiguous ? 'likely' : 'observed',
                    resolutionMethod: methodMatch.isAmbiguous ? 'heuristic' : 'ast_syntax',
                    isExplicit: !methodMatch.isAmbiguous,
                  });
                }
              }
            } else {
              const methodMatch = resolveExportedSymbol(
                imp.resolvedPath,
                `${exportedClass}.${ref.targetName}`
              );
              if (methodMatch) {
                addCandidate({
                  symbol: methodMatch.symbol,
                  confidence: 'likely',
                  resolutionMethod: 'heuristic',
                  isExplicit: false,
                });
              }
            }
          }
        }
      } else if (ref.receiverName) {
        const localStaticMethod = sourceFileSyms.get(`${ref.receiverName}.${ref.targetName}`);
        if (localStaticMethod) {
          addCandidate({
            symbol: localStaticMethod,
            confidence: 'observed',
            resolutionMethod: 'ast_syntax',
            isExplicit: true,
          });
        } else {
          for (const imp of file.resolvedImports) {
            if (!imp.resolvedPath || imp.isReExport) continue;
            if (imp.importedNames && imp.importedNames.length > 0) {
              if (isBoundLocalImport(imp, ref.receiverName)) {
                // Namespace import (ns.fn()) or static class method (Cls.fn())
                const nsMatch = resolveExportedSymbol(imp.resolvedPath, ref.targetName);
                if (nsMatch) {
                  addCandidate({
                    symbol: nsMatch.symbol,
                    confidence: nsMatch.isAmbiguous ? 'likely' : 'observed',
                    resolutionMethod: nsMatch.isAmbiguous ? 'heuristic' : 'ast_syntax',
                    isExplicit: !nsMatch.isAmbiguous,
                  });
                }
                const clsName = imp.importAliases?.[ref.receiverName] ?? ref.receiverName;
                const staticMatch = resolveExportedSymbol(
                  imp.resolvedPath,
                  `${clsName}.${ref.targetName}`
                );
                if (staticMatch) {
                  addCandidate({
                    symbol: staticMatch.symbol,
                    confidence: staticMatch.isAmbiguous ? 'likely' : 'observed',
                    resolutionMethod: staticMatch.isAmbiguous ? 'heuristic' : 'ast_syntax',
                    isExplicit: !staticMatch.isAmbiguous,
                  });
                }
              } else {
                // Untyped obj.method() heuristic: receiver type is unknown
                for (const importedSym of imp.importedNames) {
                  const clsName = imp.importAliases?.[importedSym] ?? importedSym;
                  const methodMatch = resolveExportedSymbol(
                    imp.resolvedPath,
                    `${clsName}.${ref.targetName}`
                  );
                  if (methodMatch) {
                    addCandidate({
                      symbol: methodMatch.symbol,
                      confidence: 'likely',
                      resolutionMethod: 'heuristic',
                      isExplicit: false,
                    });
                  }
                }
              }
            } else {
              // Unlisted/wildcard import with untyped receiver
              const fallbackMatch = resolveExportedSymbol(imp.resolvedPath, ref.targetName);
              if (fallbackMatch) {
                addCandidate({
                  symbol: fallbackMatch.symbol,
                  confidence: 'likely',
                  resolutionMethod: 'heuristic',
                  isExplicit: false,
                });
              }
            }
          }
        }
      } else {
        const localSym = sourceFileSyms.get(ref.targetName);
        if (localSym) {
          addCandidate({
            symbol: localSym,
            confidence: 'observed',
            resolutionMethod: 'ast_syntax',
            isExplicit: true,
          });
        } else {
          for (const imp of file.resolvedImports) {
            if (!imp.resolvedPath || imp.isReExport) continue;
            const exportedName = imp.importAliases?.[ref.targetName] ?? ref.targetName;
            if (imp.importedNames && imp.importedNames.length > 0) {
              if (isBoundLocalImport(imp, ref.targetName)) {
                const match = resolveExportedSymbol(imp.resolvedPath, exportedName);
                if (match) {
                  addCandidate({
                    symbol: match.symbol,
                    confidence: match.isAmbiguous ? 'likely' : 'observed',
                    resolutionMethod: match.isAmbiguous ? 'heuristic' : 'ast_syntax',
                    isExplicit: !match.isAmbiguous,
                  });
                }
              }
            } else {
              const match = resolveExportedSymbol(imp.resolvedPath, exportedName);
              if (match) {
                addCandidate({
                  symbol: match.symbol,
                  confidence: 'likely',
                  resolutionMethod: 'heuristic',
                  isExplicit: false,
                });
              }
            }
          }
        }
      }

      if (candidates.size === 0) continue;
      const candidateList = Array.from(candidates.values());
      const explicitList = candidateList.filter((c) => c.isExplicit);
      let chosen: CandidateEdgeMatch;
      if (explicitList.length === 1) {
        chosen = explicitList[0];
      } else if (explicitList.length > 1) {
        chosen = {
          symbol: explicitList[0].symbol,
          confidence: 'likely',
          resolutionMethod: 'heuristic',
          isExplicit: false,
        };
      } else {
        chosen = {
          symbol: candidateList[0].symbol,
          confidence: 'likely',
          resolutionMethod: 'heuristic',
          isExplicit: false,
        };
      }

      const targetSym = chosen.symbol;
      if (targetSym.id === sourceSym.id) continue;
      const edgeId = `edge:${ref.relationType.toLowerCase()}:${sourceSym.id}:${targetSym.id}`;
      if (seenSymbolEdges.has(edgeId)) continue;
      seenSymbolEdges.add(edgeId);

      edges.push({
        id: edgeId,
        revisionId: 'HEAD',
        sourceId: sourceSym.id,
        targetId: targetSym.id,
        relationType: ref.relationType,
        resolutionMethod: chosen.resolutionMethod,
        confidence: chosen.confidence,
        sourceSpan: {
          startLine: ref.line,
          startColumn: 0,
          endLine: ref.line,
          endColumn: 0,
        },
        rationale: `${ref.sourceSymbol} ${ref.relationType.toLowerCase()} ${ref.targetName} at line ${ref.line}`,
      });
    }
  }
  return edges;
}
