import { readFile } from 'node:fs/promises';
import path from 'node:path';

interface IgnoreRule {
  negated: boolean;
  dirOnly: boolean;
  regex: RegExp;
}

function globToRegex(pattern: string, anchored: boolean): RegExp {
  let out = anchored ? '^' : '(?:^|/)';
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    const next = pattern[i + 1];

    if (ch === '*' && next === '*') {
      const after = pattern[i + 2];
      if (after === '/') {
        out += '(?:.*/)?';
        i += 3;
        continue;
      }
      out += '.*';
      i += 2;
      continue;
    }

    if (ch === '*') {
      out += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }

    if ('\\^$.|+()[]{}'.includes(ch)) {
      out += '\\' + ch;
    } else {
      out += ch;
    }
    i += 1;
  }

  out += '(?:/.*)?$';
  return new RegExp(out);
}

export function parseIgnoreFile(content: string, baseRelDir = ''): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  const prefix = baseRelDir ? baseRelDir.replace(/\\/g, '/').replace(/\/+$/, '') + '/' : '';

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    let pattern = trimmed;
    let negated = false;
    if (pattern.startsWith('!')) {
      negated = true;
      pattern = pattern.slice(1).trim();
      if (!pattern) continue;
    }

    let dirOnly = false;
    if (pattern.endsWith('/')) {
      dirOnly = true;
      pattern = pattern.slice(0, -1);
      if (!pattern) continue;
    }

    const anchored = pattern.startsWith('/') || pattern.includes('/');
    const cleanPattern = pattern.replace(/^\/+/, '');
    const fullPattern = prefix
      ? anchored
        ? `${prefix}${cleanPattern}`
        : `${prefix}**/${cleanPattern}`
      : cleanPattern;

    try {
      rules.push({
        negated,
        dirOnly,
        regex: globToRegex(fullPattern, anchored || Boolean(prefix)),
      });
    } catch {
      // Ignore malformed regex patterns
    }
  }

  return rules;
}

export class IgnoreMatcher {
  private readonly rules: IgnoreRule[];

  constructor(rules: IgnoreRule[] = []) {
    this.rules = rules;
  }

  public isIgnored(relPosixPath: string, isDirectory: boolean): boolean {
    const norm = relPosixPath.replace(/\\/g, '/').replace(/^\/+/, '');
    let ignored = false;

    for (const rule of this.rules) {
      if (rule.dirOnly && !isDirectory) {
        // Still match if a parent directory matched
        const parts = norm.split('/');
        let parentMatched = false;
        for (let i = 1; i < parts.length; i += 1) {
          if (rule.regex.test(parts.slice(0, i).join('/'))) {
            parentMatched = true;
            break;
          }
        }
        if (!parentMatched) continue;
      }

      if (rule.regex.test(norm)) {
        ignored = !rule.negated;
      }
    }

    return ignored;
  }

  public extend(additionalRules: IgnoreRule[]): IgnoreMatcher {
    return new IgnoreMatcher([...this.rules, ...additionalRules]);
  }
}

export async function loadRootIgnoreMatcher(rootDirectory: string): Promise<IgnoreMatcher> {
  const rules: IgnoreRule[] = [];
  for (const fileName of ['.gitignore', '.repographignore']) {
    try {
      const content = await readFile(path.join(rootDirectory, fileName), 'utf8');
      rules.push(...parseIgnoreFile(content));
    } catch {
      // File does not exist or is unreadable
    }
  }
  return new IgnoreMatcher(rules);
}
