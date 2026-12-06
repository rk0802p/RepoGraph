import { scanRepository } from './repositoryScanner.js';

export function runScan(): string[] {
  return scanRepository('.');
}
