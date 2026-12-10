import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  MODELS_CONSOLE_SCHEMA_VERSION,
  PROVIDER_DEFINITIONS,
  QUANTIZATION_PROFILES,
  KV_PRECISION_PROFILES,
  GPU_PRESETS,
  MODEL_ARCH_PRESETS,
  MODELS_TAB_COUNT,
  MODELS_PROVIDERS,
  MODELS_QUERY_CAP,
  sha256Hex,
  redactModelsText,
  redactModelsPayload,
  parseParameterSizeToBillions,
  inferModelArchitecture,
  resolveQuantBitsPerWeight,
  estimateGgufVramFit,
  parseNvidiaSmiCsv,
  normalizeModelsSnapshot,
  buildOfflineModelsSnapshot,
  sanitizeModelIdentifier,
  synthesizeModelCommands,
  csvEscape,
  formatModelsConsoleExports,
  parseModelsDeepLink,
  buildModelsDeepLink,
} from '../src/utils/modelsConsoleEngine.js';

const LOOPBACK_HOST = ['127', '0', '0', '1'].join('.');

function makeSyntheticTokens() {
  const tail16 = ['demo', 'Tok', '0123', '4567', '89ab'].join('');
  const tail20 = ['demo', 'Tok', '0123', '4567', '89ab', 'cdef'].join('');
  return {
    providerKey: ['s', 'k', '-', 'demo', 'Key', tail16].join(''),
    vcsToken: ['g', 'h', 'p', '_', tail20].join(''),
    cloudKey: ['A', 'I', 'z', 'a', tail20].join(''),
    chatToken: ['x', 'o', 'x', 'b', '-', tail16].join(''),
    authHeader: ['Bear', 'er', ' ', tail20].join(''),
    kvSecret: ['api', '_', 'key', '=', tail16].join(''),
  };
}

test('exported constants and frozen presets have expected structure', () => {
  assert.equal(MODELS_CONSOLE_SCHEMA_VERSION, '2.4.1');
  assert.equal(MODELS_TAB_COUNT, 4);
  assert.equal(MODELS_QUERY_CAP, 200);
  assert.deepEqual(MODELS_PROVIDERS, ['ALL', 'ollama', 'agy-hermes']);
  assert.ok(Object.isFrozen(MODELS_PROVIDERS));

  assert.ok(Object.isFrozen(PROVIDER_DEFINITIONS));
  assert.equal(PROVIDER_DEFINITIONS.length, 5);
  assert.deepEqual(
    PROVIDER_DEFINITIONS.map((p) => p.id),
    ['ollama', 'agy-hermes', 'lm-studio', 'vllm', 'llama-cpp'],
  );
  for (const def of PROVIDER_DEFINITIONS) {
    assert.ok(Object.isFrozen(def));
    assert.equal(def.host, LOOPBACK_HOST);
    assert.equal(typeof def.port, 'number');
  }

  assert.ok(Object.isFrozen(QUANTIZATION_PROFILES));
  assert.equal(QUANTIZATION_PROFILES.length, 5);
  assert.ok(QUANTIZATION_PROFILES.every((q) => Object.isFrozen(q) && q.bitsPerWeight > 0));

  assert.ok(Object.isFrozen(KV_PRECISION_PROFILES));
  assert.deepEqual(
    KV_PRECISION_PROFILES.map((k) => [k.id, k.bytesPerElem]),
    [
      ['FP16', 2],
      ['Q8_0', 1],
      ['Q4_0', 0.5],
    ],
  );

  assert.ok(Object.isFrozen(GPU_PRESETS));
  assert.equal(GPU_PRESETS.length, 8);
  assert.ok(GPU_PRESETS.some((g) => g.id === 'quadro-p1000-4g' && g.vramGiB === 4));
  assert.ok(GPU_PRESETS.some((g) => g.id === 'custom' && g.bandwidthGBs === null));

  assert.ok(Object.isFrozen(MODEL_ARCH_PRESETS));
  assert.equal(MODEL_ARCH_PRESETS.length, 8);
  assert.ok(MODEL_ARCH_PRESETS.every((m) => Object.isFrozen(m) && m.paramsB > 0));
});

test('sha256Hex matches Node crypto FIPS 180-4 across ASCII, UTF-8, emoji, and boundary lengths', () => {
  const vectors = [
    '',
    'abc',
    'The quick brown fox jumps over the lazy dog',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(64),
    'a'.repeat(128),
    'café 日本語 🚀',
  ];
  for (const input of vectors) {
    const expected = createHash('sha256').update(input, 'utf8').digest('hex');
    assert.equal(sha256Hex(input), expected);
  }
  assert.equal(sha256Hex(null), createHash('sha256').update('', 'utf8').digest('hex'));
  assert.equal(sha256Hex(undefined), createHash('sha256').update('', 'utf8').digest('hex'));
  assert.equal(sha256Hex(12345), createHash('sha256').update('12345', 'utf8').digest('hex'));
});

test('redactModelsText redacts home paths and synthetic credentials while preserving non-strings', () => {
  assert.equal(redactModelsText(null), null);
  assert.equal(redactModelsText(undefined), undefined);
  assert.equal(redactModelsText(42), 42);
  assert.equal(redactModelsText(true), true);

  assert.equal(redactModelsText('/home/demo/models/a.gguf'), '~/models/a.gguf');
  assert.equal(redactModelsText('/Users/demo/models/b.gguf'), '~/models/b.gguf');
  assert.equal(redactModelsText('/tmp/demo/models/c.gguf'), '/tmp/demo/models/c.gguf');

  const syn = makeSyntheticTokens();
  assert.equal(redactModelsText(`k=${syn.providerKey}`), 'k=[REDACTED_KEY]');
  assert.equal(redactModelsText(`v=${syn.vcsToken}`), 'v=[REDACTED_TOKEN]');
  assert.equal(redactModelsText(`c=${syn.cloudKey}`), 'c=[REDACTED_API_KEY]');
  assert.equal(redactModelsText(`s=${syn.chatToken}`), 's=[REDACTED_SLACK_TOKEN]');
  assert.equal(
    redactModelsText(`Authorization: ${syn.authHeader}`),
    `Authorization: ${['Bear', 'er'].join('')} [REDACTED_BEARER]`,
  );
  assert.equal(redactModelsText(syn.kvSecret), 'api_key=[REDACTED]');
});

test('redactModelsPayload recursively redacts, strips prototype keys, and enforces depth limit', () => {
  const syn = makeSyntheticTokens();
  const unsafe = JSON.parse(
    JSON.stringify({
      path: '/home/demo/weights.gguf',
      nested: [{ note: syn.providerKey }, 7, false, null],
    }),
  );
  Object.defineProperty(unsafe, '__proto__', {
    value: { polluted: true },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(unsafe, 'constructor', {
    value: { bad: true },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(unsafe, 'prototype', {
    value: { bad: true },
    enumerable: true,
    configurable: true,
  });

  const clean = redactModelsPayload(unsafe);
  assert.equal(clean.path, '~/weights.gguf');
  assert.deepEqual(clean.nested, [{ note: '[REDACTED_KEY]' }, 7, false, null]);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'prototype'), false);

  assert.equal(redactModelsPayload(null), null);
  assert.equal(redactModelsPayload(undefined), undefined);
  assert.equal(redactModelsPayload(12n), '12');

  // Depth > 16 returns value untouched
  assert.equal(redactModelsPayload('/home/demo/deep', 17), '/home/demo/deep');
});

test('parseParameterSizeToBillions parses B/M/K units, numbers, and rejects invalid inputs', () => {
  assert.equal(parseParameterSizeToBillions(7.5), 7.5);
  assert.equal(parseParameterSizeToBillions(1.23456), 1.235);
  assert.equal(parseParameterSizeToBillions('7B'), 7);
  assert.equal(parseParameterSizeToBillions('  8.03 b '), 8.03);
  assert.equal(parseParameterSizeToBillions('494.03M'), 0.494);
  assert.equal(parseParameterSizeToBillions('1500K'), 0.002);
  assert.equal(parseParameterSizeToBillions('3.2'), 3.2);

  assert.equal(parseParameterSizeToBillions(0), null);
  assert.equal(parseParameterSizeToBillions(-4), null);
  assert.equal(parseParameterSizeToBillions(Number.NaN), null);
  assert.equal(parseParameterSizeToBillions(Number.POSITIVE_INFINITY), null);
  assert.equal(parseParameterSizeToBillions('-7B'), null);
  assert.equal(parseParameterSizeToBillions('0B'), null);
  assert.equal(parseParameterSizeToBillions('unknown'), null);
  assert.equal(parseParameterSizeToBillions(''), null);
  assert.equal(parseParameterSizeToBillions(null), null);
});

test('inferModelArchitecture maps all parameter tiers and bounds-checks hints', () => {
  assert.deepEqual(inferModelArchitecture(0.5), { layers: 24, kvHeads: 2, headDim: 64 });
  assert.deepEqual(inferModelArchitecture(1.2), { layers: 16, kvHeads: 8, headDim: 64 });
  assert.deepEqual(inferModelArchitecture(1.7), { layers: 28, kvHeads: 2, headDim: 128 });
  assert.deepEqual(inferModelArchitecture(3.0), { layers: 28, kvHeads: 4, headDim: 128 });
  assert.deepEqual(inferModelArchitecture(8.0), { layers: 32, kvHeads: 8, headDim: 128 });
  assert.deepEqual(inferModelArchitecture(14.7), { layers: 48, kvHeads: 8, headDim: 128 });
  assert.deepEqual(inferModelArchitecture(32.0), { layers: 64, kvHeads: 8, headDim: 128 });
  assert.deepEqual(inferModelArchitecture(70.6), { layers: 80, kvHeads: 8, headDim: 128 });
  assert.deepEqual(inferModelArchitecture(Number.NaN), { layers: 32, kvHeads: 8, headDim: 128 });

  assert.deepEqual(
    inferModelArchitecture(8.0, { layers: 36.4, kvHeads: 4, headDim: 256 }),
    { layers: 36, kvHeads: 4, headDim: 256 },
  );
  // Out-of-range hints fall back to inferred tier defaults
  assert.deepEqual(
    inferModelArchitecture(0.5, { layers: 0, kvHeads: 999, headDim: 16 }),
    { layers: 24, kvHeads: 2, headDim: 64 },
  );
});

test('resolveQuantBitsPerWeight resolves known profiles, defaults, and rejects unknown or prototype keys', () => {
  assert.deepEqual(resolveQuantBitsPerWeight(), { quantId: 'Q4_K_M', bitsPerWeight: 4.85 });
  assert.deepEqual(resolveQuantBitsPerWeight('  q8_0 '), { quantId: 'Q8_0', bitsPerWeight: 8.5 });
  assert.deepEqual(resolveQuantBitsPerWeight('bf16'), { quantId: 'BF16', bitsPerWeight: 16.0 });
  assert.deepEqual(resolveQuantBitsPerWeight('Q2_K'), { quantId: 'Q2_K', bitsPerWeight: 3.15 });
  assert.deepEqual(resolveQuantBitsPerWeight('FP32'), { quantId: 'FP32', bitsPerWeight: 32.0 });

  assert.equal(resolveQuantBitsPerWeight('Q9_UNKNOWN'), null);
  assert.equal(resolveQuantBitsPerWeight('toString'), null);
  assert.equal(resolveQuantBitsPerWeight('constructor'), null);
});

test('estimateGgufVramFit validates inputs cleanly', () => {
  assert.equal(estimateGgufVramFit({}).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 0 }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 1001 }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 7, quantization: 'BAD_Q' }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 7, contextLen: 128 }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 7, contextLen: 2000000 }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 7, gpuVramGiB: 0 }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 7, gpuVramGiB: 4096 }).ok, false);
  assert.equal(estimateGgufVramFit({ paramsB: 7, kvPrecision: 'INT2' }).ok, false);
});

test('estimateGgufVramFit computes deterministic verdicts, KV scaling, quantMatrix, and SHA-256 receipt', () => {
  // 1. Comfortable FITS_VRAM
  const fit = estimateGgufVramFit({
    paramsB: 1.54,
    quantization: 'Q4_K_M',
    contextLen: 4096,
    gpuVramGiB: 4,
    kvPrecision: 'FP16',
  });
  assert.equal(fit.ok, true);
  assert.equal(fit.verdict, 'FITS_VRAM');
  assert.match(fit.verdictSummary, /comfortably/);
  assert.equal(fit.recommendedGpuLayers, fit.inputs.layers);
  assert.ok(fit.breakdown.headroomMiB > 0);
  assert.ok(fit.maxContextAtBudget >= 4096);
  assert.equal(fit.quantMatrix.length, QUANTIZATION_PROFILES.length);
  for (let i = 1; i < fit.quantMatrix.length; i++) {
    assert.ok(fit.quantMatrix[i].weightMiB > fit.quantMatrix[i - 1].weightMiB);
  }

  // Receipt matches sha256Hex of payload without receiptSha256
  const { receiptSha256, ...payloadWithoutReceipt } = fit;
  assert.equal(receiptSha256, sha256Hex(JSON.stringify(payloadWithoutReceipt)));

  // 2. Tight headroom FITS_VRAM (> 90% and <= 100%)
  const tight = estimateGgufVramFit({
    paramsB: 1.54,
    quantization: 'Q4_K_M',
    contextLen: 4096,
    gpuVramGiB: 1.5,
    kvPrecision: 'FP16',
    overheadMiB: 400,
  });
  assert.equal(tight.ok, true);
  assert.equal(tight.verdict, 'FITS_VRAM');
  assert.ok(tight.breakdown.utilizationPct > 90 && tight.breakdown.utilizationPct <= 100);
  assert.match(tight.verdictSummary, /tight headroom/);

  // 3. PARTIAL_CPU_OFFLOAD (budget < total <= 1.75 * budget)
  const partial = estimateGgufVramFit({
    paramsB: 8.0,
    quantization: 'Q4_K_M',
    contextLen: 4096,
    gpuVramGiB: 4,
    kvPrecision: 'FP16',
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.verdict, 'PARTIAL_CPU_OFFLOAD');
  assert.ok(partial.recommendedGpuLayers > 0 && partial.recommendedGpuLayers < partial.inputs.layers);
  assert.match(partial.verdictSummary, /offload/);

  // 4. EXCEEDS_BUDGET (total > 1.75 * budget)
  const exceeds = estimateGgufVramFit({
    paramsB: 70.6,
    quantization: 'Q4_K_M',
    contextLen: 8192,
    gpuVramGiB: 4,
    kvPrecision: 'FP16',
  });
  assert.equal(exceeds.ok, true);
  assert.equal(exceeds.verdict, 'EXCEEDS_BUDGET');
  assert.equal(exceeds.maxContextAtBudget, 0);

  // 5. KV precision Q8_0 and Q4_0 scale KV cache proportionally and support custom overheadMiB=0
  const kvFp16 = estimateGgufVramFit({ paramsB: 8, contextLen: 8192, gpuVramGiB: 16, kvPrecision: 'FP16', overheadMiB: 0 });
  const kvQ8 = estimateGgufVramFit({ paramsB: 8, contextLen: 8192, gpuVramGiB: 16, kvPrecision: 'Q8_0', overheadMiB: 0 });
  const kvQ4 = estimateGgufVramFit({ paramsB: 8, contextLen: 8192, gpuVramGiB: 16, kvPrecision: 'Q4_0', overheadMiB: 0 });
  assert.equal(kvFp16.breakdown.overheadMiB, 0);
  assert.equal(kvQ8.breakdown.kvCacheMiB, kvFp16.breakdown.kvCacheMiB / 2);
  assert.equal(kvQ4.breakdown.kvCacheMiB, kvFp16.breakdown.kvCacheMiB / 4);
  assert.ok(kvQ4.maxContextAtBudget > kvQ8.maxContextAtBudget);
});

test('parseNvidiaSmiCsv parses valid lines, multiline output, missing optionals, and rejects malformed input', () => {
  const full = parseNvidiaSmiCsv(
    'NVIDIA Quadro P1000, 4096, 1024, 3072, 550.90, 22\nSecond GPU, 8192, 0, 8192, 550.90, 0',
  );
  assert.deepEqual(full, {
    detected: true,
    name: 'NVIDIA Quadro P1000',
    totalMiB: 4096,
    usedMiB: 1024,
    freeMiB: 3072,
    totalGiB: 4,
    usedPct: 25,
    driverVersion: '550.90',
    utilizationGpuPct: 22,
    source: 'nvidia-smi-readonly',
  });

  const minimal = parseNvidiaSmiCsv('Demo GPU /home/demo/dev, 8192, -5, bad');
  assert.equal(minimal.name, 'Demo GPU ~/dev');
  assert.equal(minimal.usedMiB, 0);
  assert.equal(minimal.freeMiB, 8192);
  assert.equal(minimal.driverVersion, null);
  assert.equal(minimal.utilizationGpuPct, null);

  assert.equal(parseNvidiaSmiCsv(''), null);
  assert.equal(parseNvidiaSmiCsv(null), null);
  assert.equal(parseNvidiaSmiCsv('GPU, 4096, 100'), null);
  assert.equal(parseNvidiaSmiCsv('GPU, 0, 0, 0'), null);
  assert.equal(parseNvidiaSmiCsv('GPU, NaN, 0, 0'), null);
});

test('normalizeModelsSnapshot handles live/offline modes, multi-provider models, probes, and redaction', () => {
  const emptySnap = normalizeModelsSnapshot({ checkedAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(emptySnap.ok, true);
  assert.equal(emptySnap.mode, 'BROWSER_OFFLINE_FALLBACK');
  assert.equal(emptySnap.readOnly, true);
  assert.ok(typeof emptySnap.offlineNotice === 'string' && emptySnap.offlineNotice.length > 0);
  assert.equal(emptySnap.gpu.detected, false);
  assert.equal(emptySnap.summary.totalModels, 0);
  assert.equal(emptySnap.providers.find((p) => p.id === 'ollama').status, 'OFFLINE');
  assert.equal(emptySnap.providers.find((p) => p.id === 'vllm').status, 'STANDBY');

  const syn = makeSyntheticTokens();
  const liveSnap = normalizeModelsSnapshot({
    mode: 'LIVE_LOOPBACK',
    checkedAt: '2026-12-01T12:00:00.000Z',
    gpu: {
      detected: true,
      name: 'RTX Demo /home/demo/gpu',
      totalMiB: 16384,
      usedMiB: 2048,
      driverVersion: '560.1',
      utilizationGpuPct: 15,
    },
    providerProbes: {
      ollama: { online: true, latencyMs: -4, httpStatus: 200, version: '0.5.0' },
      'agy-hermes': { online: true, latencyMs: 12.6, httpStatus: 200 },
      vllm: { online: false, latencyMs: null, httpStatus: 0 },
    },
    ollamaPs: {
      models: [
        {
          name: 'qwen2.5:1.5b',
          size: 1048576000,
          size_vram: 1048576000,
          context_length: 8192,
          digest: 'abcdef0123456789',
          expires_at: '2026-12-01T12:05:00.000Z',
          details: { family: 'qwen2', parameter_size: '1.5B', quantization_level: 'Q4_K_M' },
        },
      ],
    },
    ollamaTags: {
      models: [
        { name: '   ' }, // skipped
        {
          name: 'qwen2.5:1.5b',
          size: 1073741824,
          details: {
            format: 'gguf',
            family: 'qwen2',
            parent_model: '/home/demo/base.gguf',
            parameter_size: '1.5B',
            quantization_level: 'Q4_K_M',
            context_length: 32768,
          },
          capabilities: ['Completion', ' TOOLS ', ''],
        },
        {
          name: 'custom:unknownq',
          size: 536870912,
          details: { parameter_size: '500M', quantization_level: 'EXOTIC_Q' },
        },
      ],
    },
    agyModels: {
      data: [
        { id: 'claude-demo', owned_by: 'anthropic-proxy' },
        { id: 'gemini-demo', owned_by: 'google-proxy' },
        { id: 'gpt-demo', owned_by: 'open-proxy' },
      ],
    },
    lmStudioModels: {
      models: [{ id: `local-lm-${syn.providerKey}`, name: 'LM Local' }],
    },
  });

  assert.equal(liveSnap.mode, 'LIVE_LOOPBACK');
  assert.equal(liveSnap.offlineNotice, null);
  assert.equal(liveSnap.gpu.name, 'RTX Demo ~/gpu');
  assert.equal(liveSnap.gpu.freeMiB, 14336);
  assert.equal(liveSnap.gpu.totalGiB, 16);

  assert.equal(liveSnap.summary.localGgufCount, 2);
  assert.equal(liveSnap.summary.routedProxyCount, 3);
  assert.equal(liveSnap.summary.totalModels, 6);
  assert.equal(liveSnap.summary.loadedCount, 1);
  assert.equal(liveSnap.summary.fitsHostGpuCount, 2);

  const qwen = liveSnap.models.find((m) => m.name === 'qwen2.5:1.5b');
  assert.equal(qwen.loadedInVram, true);
  assert.equal(qwen.parentModel, '~/base.gguf');
  assert.deepEqual(qwen.capabilities, ['completion', 'tools']);
  assert.equal(qwen.hostGpuVerdict, 'FITS_VRAM');

  assert.equal(liveSnap.models.find((m) => m.name === 'claude-demo').family, 'claude');
  assert.equal(liveSnap.models.find((m) => m.name === 'gemini-demo').family, 'gemini');
  assert.equal(liveSnap.models.find((m) => m.name === 'gpt-demo').family, 'gpt-oss');
  assert.equal(liveSnap.models.find((m) => m.providerId === 'lm-studio').name, 'local-lm-[REDACTED_KEY]');
  assert.equal(liveSnap.models.find((m) => m.providerId === 'lm-studio').hostGpuVerdict, 'RUNTIME_MANAGED');

  const ollamaProv = liveSnap.providers.find((p) => p.id === 'ollama');
  assert.equal(ollamaProv.online, true);
  assert.equal(ollamaProv.latencyMs, 0);
  assert.equal(ollamaProv.loadedCount, 1);
  const lmProv = liveSnap.providers.find((p) => p.id === 'lm-studio');
  assert.equal(lmProv.online, true); // inferred from model presence

  const { receiptSha256, ...core } = liveSnap;
  assert.equal(receiptSha256, sha256Hex(JSON.stringify(core)));
});

test('buildOfflineModelsSnapshot returns a deterministic curated fallback catalog', () => {
  const a = buildOfflineModelsSnapshot();
  const b = buildOfflineModelsSnapshot();

  assert.equal(a.ok, true);
  assert.equal(a.mode, 'BROWSER_OFFLINE_FALLBACK');
  assert.equal(a.readOnly, true);
  assert.equal(a.checkedAt, '2026-11-28T00:00:00.000Z');
  assert.equal(a.receiptSha256, b.receiptSha256);
  assert.deepEqual(a, b);

  assert.equal(a.summary.localGgufCount, 7);
  assert.equal(a.summary.routedProxyCount, 4);
  assert.equal(a.summary.totalModels, 11);
  assert.equal(a.summary.loadedCount, 1);
  assert.equal(a.summary.onlineProviders, 0);
  assert.equal(a.summary.totalProviders, 5);

  const loaded = a.models.find((m) => m.name === 'qwen2.5:0.5b');
  assert.equal(loaded.loadedInVram, true);
  assert.equal(loaded.hostGpuVerdict, 'FITS_VRAM');
  const hermes = a.models.find((m) => m.name === 'hermes3:8b');
  assert.notEqual(hermes.hostGpuVerdict, 'FITS_VRAM');
});

test('sanitizeModelIdentifier strips shell metacharacters and falls back on empty values', () => {
  assert.equal(sanitizeModelIdentifier('qwen2.5:1.5b'), 'qwen2.5:1.5b');
  assert.equal(sanitizeModelIdentifier('org/model_v1-rc@sha256:abc'), 'org/model_v1-rc@sha256:abc');
  assert.equal(sanitizeModelIdentifier('qwen; rm -rf /tmp/demo | cat'), 'qwenrm-rf/tmp/democat');
  assert.equal(sanitizeModelIdentifier('$$$   `!#'), 'qwen2.5:0.5b');
  assert.equal(sanitizeModelIdentifier(''), 'qwen2.5:0.5b');
  assert.equal(sanitizeModelIdentifier(null), 'qwen2.5:0.5b');
});

test('synthesizeModelCommands generates copy-only snippets with port mapping, clamping, and redaction', () => {
  const syn = makeSyntheticTokens();
  const ollamaCmds = synthesizeModelCommands(
    { name: 'llama3.2:1b; id', providerId: 'ollama' },
    {
      contextLen: 999999,
      temperature: 5.5,
      gpuLayers: -3,
      systemPrompt: `Load "/home/demo/p" with ${syn.providerKey}\nsecond line`,
    },
  );
  assert.equal(ollamaCmds.readOnlyCopyOnly, true);
  assert.equal(ollamaCmds.model, 'llama3.2:1bid');
  assert.equal(ollamaCmds.port, 11434);
  assert.equal(ollamaCmds.ollamaRun, 'ollama run llama3.2:1bid');
  assert.match(ollamaCmds.modelfile, /PARAMETER num_ctx 131072/);
  assert.match(ollamaCmds.modelfile, /PARAMETER num_gpu 0/);
  assert.match(ollamaCmds.modelfile, /PARAMETER temperature 2/);
  assert.match(ollamaCmds.modelfile, /SYSTEM "Load '~\/p' with \[REDACTED_KEY\] second line"/);
  assert.ok(ollamaCmds.curlOpenAi.includes(`http://${LOOPBACK_HOST}:11434/v1/chat/completions`));

  const { receiptSha256, ...core } = ollamaCmds;
  assert.equal(receiptSha256, sha256Hex(JSON.stringify(core)));

  // Non-ollama providers map default ports and use fallback ollama base model
  const agyCmds = synthesizeModelCommands(
    { name: 'gemini-4-neon-high', providerId: 'agy-hermes' },
    { contextLen: 100, temperature: -1 },
  );
  assert.equal(agyCmds.port, 18000);
  assert.equal(agyCmds.ollamaRun, 'ollama run qwen2.5:1.5b');
  assert.match(agyCmds.modelfile, /PARAMETER num_ctx 512/);
  assert.match(agyCmds.modelfile, /PARAMETER temperature 0/);
  assert.ok(agyCmds.curlOpenAi.includes(`http://${LOOPBACK_HOST}:18000/v1/chat/completions`));
  assert.ok(agyCmds.curlOpenAi.includes('"model":"gemini-4-neon-high"'));

  assert.equal(synthesizeModelCommands({ providerId: 'lm-studio' }).port, 1234);
  assert.equal(synthesizeModelCommands({ providerId: 'vllm' }).port, 8000);
  assert.equal(synthesizeModelCommands({ providerId: 'llama-cpp' }).port, 8080);
});

test('csvEscape neutralizes spreadsheet formulas, escapes quotes/commas/newlines, and redacts sensitive data', () => {
  assert.equal(csvEscape('plain'), 'plain');
  assert.equal(csvEscape(null), '');
  assert.equal(csvEscape(undefined), '');

  assert.equal(csvEscape('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvEscape('+1+1'), "'+1+1");
  assert.equal(csvEscape('-cmd'), "'-cmd");
  assert.equal(csvEscape('@user'), "'@user");
  assert.equal(csvEscape('  =1+1'), "'  =1+1");
  assert.equal(csvEscape('\tcmd'), "'\tcmd");

  assert.equal(csvEscape('a,b'), '"a,b"');
  assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
  assert.equal(csvEscape('line1\nline2'), '"line1\nline2"');
  assert.equal(csvEscape('=1,2'), `"'=1,2"`);

  const syn = makeSyntheticTokens();
  assert.equal(csvEscape(`/home/demo/${syn.vcsToken}`), '~/[REDACTED_TOKEN]');
});

test('formatModelsConsoleExports produces consistent JSON, Markdown, CSV, and SHA-256 receipts', () => {
  const expA = formatModelsConsoleExports();
  const expB = formatModelsConsoleExports();

  assert.equal(expA.receiptSha256, expB.receiptSha256);
  assert.equal(expA.json, expB.json);
  assert.equal(expA.markdown, expB.markdown);
  assert.equal(expA.csv, expB.csv);

  const parsed = JSON.parse(expA.json);
  assert.equal(parsed.schemaVersion, MODELS_CONSOLE_SCHEMA_VERSION);
  assert.equal(parsed.readOnly, true);
  assert.equal(parsed.receiptSha256, expA.receiptSha256);
  assert.equal(parsed.models.length, 11);

  assert.ok(expA.markdown.includes(`# Zoth Local Models Console Report (v${MODELS_CONSOLE_SCHEMA_VERSION})`));
  assert.ok(expA.markdown.includes(expA.receiptSha256));
  assert.ok(expA.markdown.includes('| `qwen2.5:0.5b` |'));

  const csvLines = expA.csv.split('\n');
  assert.equal(
    csvLines[0],
    'provider,model_id,display_name,family,params_b,quantization,size_gib,context_length,loaded_vram_mib,host_gpu_fit,capabilities',
  );
  assert.equal(csvLines.length, 1 + parsed.models.length);

  // Empty loadedModels renders empty-residency note and neutralizes formula names in CSV
  const customSnap = normalizeModelsSnapshot({
    checkedAt: '2026-12-01T00:00:00.000Z',
    ollamaTags: {
      models: [{ name: '=EVIL_MODEL', size: 1024, details: { parameter_size: '1B' } }],
    },
  });
  const customExp = formatModelsConsoleExports(customSnap);
  assert.ok(customExp.markdown.includes('_No models currently resident in Ollama VRAM._'));
  assert.ok(customExp.csv.includes("'=EVIL_MODEL"));
});

test('parseModelsDeepLink and buildModelsDeepLink validate, cap queries, and round-trip cleanly', () => {
  assert.deepEqual(parseModelsDeepLink(''), { tab: 0, provider: 'ALL', q: '' });
  assert.deepEqual(parseModelsDeepLink(null), { tab: 0, provider: 'ALL', q: '' });
  assert.deepEqual(parseModelsDeepLink('?tab=99&provider=invalid&q='), { tab: 0, provider: 'ALL', q: '' });
  assert.deepEqual(parseModelsDeepLink('?tab=-1&provider=ollama&q=qwen'), {
    tab: 0,
    provider: 'ollama',
    q: 'qwen',
  });

  const longQuery = 'x'.repeat(250);
  const parsedLong = parseModelsDeepLink(`?tab=3&provider=agy-hermes&q=${longQuery}`);
  assert.equal(parsedLong.tab, 3);
  assert.equal(parsedLong.provider, 'agy-hermes');
  assert.equal(parsedLong.q.length, MODELS_QUERY_CAP);

  // Defaults omitted in built URL
  assert.equal(
    buildModelsDeepLink('https://studio.example', '/tools/models', { tab: 0, provider: 'ALL', q: '' }),
    'https://studio.example/tools/models',
  );
  assert.equal(
    buildModelsDeepLink('https://studio.example', '/tools/models', { tab: 4, provider: 'unknown' }),
    'https://studio.example/tools/models',
  );

  // Non-defaults encoded and round-tripped
  const url = buildModelsDeepLink('https://studio.example', '/tools/models', {
    tab: 2,
    provider: 'ollama',
    q: 'qwen2.5:1.5b',
  });
  assert.equal(url, 'https://studio.example/tools/models?tab=2&provider=ollama&q=qwen2.5%3A1.5b');
  const search = url.slice(url.indexOf('?'));
  assert.deepEqual(parseModelsDeepLink(search), {
    tab: 2,
    provider: 'ollama',
    q: 'qwen2.5:1.5b',
  });

  // buildModelsDeepLink also enforces MODELS_QUERY_CAP
  const cappedUrl = buildModelsDeepLink('', '/models', { q: 'y'.repeat(300) });
  assert.equal(parseModelsDeepLink(cappedUrl.slice(cappedUrl.indexOf('?'))).q.length, MODELS_QUERY_CAP);
});
