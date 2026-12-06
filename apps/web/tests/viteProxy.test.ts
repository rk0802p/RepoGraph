import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import viteConfig from '../vite.config.js';

describe('Vite dev server /api proxy configuration', () => {
  it('targets 127.0.0.1:3000 instead of localhost to avoid IPv6 ::1 ECONNREFUSED 500s', () => {
    const resolved = typeof viteConfig === 'function'
      ? viteConfig({ mode: 'development', command: 'serve' })
      : viteConfig;
    const apiProxy = resolved.server?.proxy?.['/api'];
    assert.ok(apiProxy && typeof apiProxy === 'object', 'expected /api proxy entry in vite.config.ts');
    const target = (apiProxy as { target?: string }).target;
    assert.equal(target, 'http://127.0.0.1:3000');
  });
});
