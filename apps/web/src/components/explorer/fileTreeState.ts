import type { AnalyzedFile } from "../../api";

export const FILE_TREE_COLLAPSE_THRESHOLD = 200;

/**
 * Collects all ancestor directory paths when the file count exceeds
 * FILE_TREE_COLLAPSE_THRESHOLD so large repositories do not mount thousands
 * of DOM rows on initial load.
 */
export function collectDefaultCollapsedFolders(
  files: AnalyzedFile[],
  threshold: number = FILE_TREE_COLLAPSE_THRESHOLD
): Set<string> {
  if (files.length <= threshold) return new Set();
  const folders = new Set<string>();
  for (const f of files) {
    const parts = f.path.replace(/\\/g, "/").split("/");
    for (let i = 1; i < parts.length; i++) {
      folders.add(parts.slice(0, i).join("/"));
    }
  }
  return folders;
}

/**
 * Removes all ancestor directory paths of selectedFile from collapsedFolders.
 * Returns the original Set reference if no change was needed.
 */
export function expandAncestorsForFile(
  collapsedFolders: Set<string>,
  selectedFilePath: string | null | undefined
): Set<string> {
  if (!selectedFilePath) return collapsedFolders;
  const parts = selectedFilePath.replace(/\\/g, "/").split("/");
  if (parts.length <= 1) return collapsedFolders;

  let changed = false;
  const next = new Set(collapsedFolders);
  for (let i = 1; i < parts.length; i++) {
    const ancestor = parts.slice(0, i).join("/");
    if (next.delete(ancestor)) changed = true;
  }
  return changed ? next : collapsedFolders;
}

/**
 * Computes the collapsedFolders set when a search query is active by removing
 * all matching ancestor directories from the collapsed set.
 */
export function expandAncestorsForSearch(
  collapsedFolders: Set<string>,
  autoExpandedFolders: Set<string>
): Set<string> {
  if (autoExpandedFolders.size === 0) return collapsedFolders;
  const next = new Set(collapsedFolders);
  for (const folder of autoExpandedFolders) {
    next.delete(folder);
  }
  return next;
}
