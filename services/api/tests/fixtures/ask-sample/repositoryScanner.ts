export function scanRepository(rootDir: string): string[] {
  return discoverFiles(rootDir);
}

function discoverFiles(dir: string): string[] {
  return [`${dir}/index.ts`];
}
