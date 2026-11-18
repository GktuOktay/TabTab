import { P1 } from '../../test/fixtures'

// Runner kartı testleri için sözleşmeye uygun örnek yanıtlar (spec-0007).
export const RUNNER_SETTINGS = {
  enabled: false,
  projects: [] as string[],
  debounceMinutes: 10,
  cacheTtlMinutes: 55,
  resumeMaxTranscriptTokens: 80000,
  maxConcurrent: 1,
  dailyTokenCap: 2000000,
  quietStart: null,
  quietEnd: null,
  triageEnabled: true,
  triageModel: 'haiku',
  workerModel: 'sonnet',
}

export const RUNNER_METRICS = {
  days: 7,
  totals: { runs: 4, handledItems: 2, tokens: 2990, inputTokens: 350, outputTokens: 575, cacheReadTokens: 2000, cacheWriteTokens: 510, tokensPerItem: 1495, cacheHitRatio: 0.675 },
  byMode: [
    { mode: 'resumed', runs: 1, tokens: 575, avgTokens: 575 },
    { mode: 'fresh', runs: 2, tokens: 2300, avgTokens: 1150 },
    { mode: 'triage', runs: 1, tokens: 115, avgTokens: 115 },
  ],
  daily: [
    { day: '2026-11-17', tokens: 0, runs: 0 },
    { day: '2026-11-18', tokens: 2990, runs: 4 },
  ],
  today: { tokens: 2990, cap: 2000000, capReached: false },
  baseline: {
    entries: [{ id: P1, day: '2026-11-17', label: 'Elle oturum', items: 2, inputTokens: 10000, outputTokens: 2000, cacheReadTokens: 6000, cacheWriteTokens: 2000, source: 'manual', createdAt: '2026-11-17T10:00:00.000Z' }],
    items: 2,
    tokens: 20000,
    tokensPerItem: 10000,
  },
  comparison: { runnerTokensPerItem: 1495, manualTokensPerItem: 10000, savingsRatio: 0.8505 },
}
