// Invented benchmark results with details, for the tests of the share dialog.
import type { BenchmarkResult } from "../../lib/types";
import type { BenchmarkDetails, Spread } from "../../lib/benchmark-types";

type Sample = {
  model: string; speed: number; runs?: number; parameters?: string; quantization?: string; reading?: number; firstToken?: number; load?: number;
  protocol?: number; engine?: BenchmarkDetails["engine"]; hardware?: BenchmarkDetails["hardware"]; old?: boolean;
};

const spread = (median: number, count: number, by = 0.04): Spread => ({ median, min: median * (1 - by), max: median * (1 + by * 0.7), count });
export const HARDWARE = { chip: "Example Chip 12-core", memoryBytes: 64 * 1024 ** 3, gpu: { name: "Example GPU", memoryBytes: 16 * 1024 ** 3 }, platform: "linux", arch: "x64" };

export const results = (samples: Sample[]): BenchmarkResult[] =>
  samples.map((s, i) => {
    const runs = s.runs ?? 5;
    return {
      id: i + 1,
      engine: "ollama",
      model: s.model,
      createdAt: new Date(2026, 11, 20, 12, 0, i).getTime(),
      cold: false,
      tokens: 200,
      tokensPerSecond: s.speed,
      promptPerSecond: s.reading ?? 0,
      loadMs: 0,
      totalMs: 5000,
      protocol: s.protocol ?? 2,
      details: s.old
        ? null
        : {
            mode: "standard",
            planned: { short: runs, long: 0 },
            runs: [],
            failed: 0,
            generation: spread(s.speed, runs),
            reading: s.reading ? spread(s.reading, runs) : null,
            firstToken: s.firstToken ? spread(s.firstToken, runs) : null,
            longGeneration: null,
            longReading: null,
            loadMs: s.load ?? null,
            settings: { temperature: 0, seed: 42, maxTokens: 300 },
            engine: s.engine ?? { name: "Ollama", kind: "ollama", version: "0.20.1" },
            model: { parameters: s.parameters ?? null, quantization: s.quantization ?? null, contextLength: 8192 },
            hardware: s.hardware === undefined ? HARDWARE : s.hardware,
            loam: "0.2.0",
          },
    };
  });
