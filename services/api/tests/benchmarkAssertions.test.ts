import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertBenchmarkBudgets } from '../../../scripts/benchmark.js';

describe('CI-02: Benchmark timing assertions', () => {
  it('skips absolute-time assertions when REPOGRAPH_BENCHMARK_ASSERT is not set', () => {
    const asserted = assertBenchmarkBudgets(
      { avgParseDurationMs: 99_999, lrgImpactTime: 999, searchP95Ms: 999 },
      {}
    );
    assert.equal(asserted, false);
  });

  it('enforces absolute-time assertions when REPOGRAPH_BENCHMARK_ASSERT=1', () => {
    assert.throws(
      () =>
        assertBenchmarkBudgets(
          { avgParseDurationMs: 12_000, lrgImpactTime: 10, searchP95Ms: 10 },
          { REPOGRAPH_BENCHMARK_ASSERT: '1' }
        ),
      /exceeded 10000ms budget/
    );

    const passed = assertBenchmarkBudgets(
      { avgParseDurationMs: 500, lrgImpactTime: 5, searchP95Ms: 2 },
      { REPOGRAPH_BENCHMARK_ASSERT: '1' }
    );
    assert.equal(passed, true);
  });
});
