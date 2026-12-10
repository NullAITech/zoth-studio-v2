import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  NETRUNNER_MEMORY_SCHEMA_VERSION,
  NETRUNNER_MEMORY_DAEMON_PORT,
  DEFAULT_STDP_PARAMS,
  NEUROMODULATOR_PROFILES,
  NEUROMODULATOR_BY_ID,
  DEFAULT_RECALL_WEIGHTS,
  OFFLINE_CURATED_ENGRAMS,
  OFFLINE_CURATED_EDGES,
  NETRUNNER_TAB_COUNT,
  NETRUNNER_HOPS,
  sha256Hex,
  redactMemoryText,
  redactMemoryPayload,
  resolveNeuromodulatorProfile,
  computeStdpDelta,
  sampleStdpCurve,
  computeEbbinghausRetention,
  sampleRetentionCurve,
  tokenizeText,
  buildHashedNgramVector,
  cosineSimilarity,
  runHybridRecall,
  computeAssociativeTrace,
  buildDeterministicGraphLayout,
  normalizeNetrunnerMemorySnapshot,
  buildOfflineNetrunnerMemorySnapshot,
  evaluateNetrunnerMemory,
  synthesizeMemoryPlaybooks,
  escapeCsvFormulaCell,
  formatNetrunnerMemoryExports,
  parseNetrunnerDeepLink,
  buildNetrunnerDeepLink,
} from '../src/utils/netrunnerMemoryEngine.js';

const LOOPBACK_HOST = ['127', '0', '0', '1'].join('.');

function makeSyntheticToken(kind) {
  const tail = ['demo', 'tok', '0123456789abcdef'].join('');
  if (kind === 'openai') return ['s', 'k', '-', tail].join('');
  if (kind === 'github') return ['g', 'h', 'p', '_', tail].join('');
  if (kind === 'xai') return ['x', 'a', 'i', '-', tail].join('');
  if (kind === 'google') return ['A', 'I', 'z', 'a', tail, '9876'].join('');
  if (kind === 'auth') return [['B', 'e', 'a', 'r', 'e', 'r'].join(''), [' ', tail].join('')].join('');
  if (kind === 'pem') {
    const hdr = ['-----', 'BEGIN ', 'DEMO ', 'PRIVATE ', 'KEY', '-----'].join('');
    const ftr = ['-----', 'END ', 'DEMO ', 'PRIVATE ', 'KEY', '-----'].join('');
    return `${hdr}\n${tail}\n${ftr}`;
  }
  return ['demo', 'tok', '01'].join('_');
}

describe('netrunnerMemoryEngine constants and frozen invariants', () => {
  it('exports valid schema, daemon port, tab count, and hop bounds', () => {
    assert.equal(NETRUNNER_MEMORY_SCHEMA_VERSION, '2.4.1');
    assert.equal(NETRUNNER_MEMORY_DAEMON_PORT, 8094);
    assert.equal(NETRUNNER_TAB_COUNT, 4);
    assert.deepEqual(NETRUNNER_HOPS, [1, 2, 3]);
    assert.equal(Object.isFrozen(NETRUNNER_HOPS), true);
  });

  it('exports frozen STDP defaults and normalized recall weights', () => {
    assert.equal(Object.isFrozen(DEFAULT_STDP_PARAMS), true);
    assert.equal(DEFAULT_STDP_PARAMS.aPlus, 0.85);
    assert.equal(DEFAULT_STDP_PARAMS.aMinus, 0.45);
    assert.equal(DEFAULT_STDP_PARAMS.tauPlusMs, 16.8);
    assert.equal(DEFAULT_STDP_PARAMS.tauMinusMs, 33.7);
    assert.equal(DEFAULT_STDP_PARAMS.wMin, 0.0);
    assert.equal(DEFAULT_STDP_PARAMS.wMax, 1.0);
    assert.equal(DEFAULT_STDP_PARAMS.initialWeight, 0.5);

    assert.equal(Object.isFrozen(DEFAULT_RECALL_WEIGHTS), true);
    const weightSum = DEFAULT_RECALL_WEIGHTS.bm25 + DEFAULT_RECALL_WEIGHTS.cosine + DEFAULT_RECALL_WEIGHTS.salience;
    assert.ok(Math.abs(weightSum - 1.0) < 1e-9);
  });

  it('exports 5 frozen neuromodulator profiles indexed consistently in NEUROMODULATOR_BY_ID', () => {
    assert.equal(Object.isFrozen(NEUROMODULATOR_PROFILES), true);
    assert.equal(Object.isFrozen(NEUROMODULATOR_BY_ID), true);
    assert.equal(NEUROMODULATOR_PROFILES.length, 5);

    const expectedIds = ['balanced', 'dopamine', 'norepinephrine', 'acetylcholine', 'serotonin'];
    assert.deepEqual(NEUROMODULATOR_PROFILES.map((p) => p.id), expectedIds);

    for (const profile of NEUROMODULATOR_PROFILES) {
      assert.equal(Object.isFrozen(profile), true);
      assert.strictEqual(NEUROMODULATOR_BY_ID[profile.id], profile);
      assert.ok(profile.ltpGain > 0);
      assert.ok(profile.ltdGain > 0);
      assert.ok(profile.decayMultiplier > 0);
    }
  });

  it('exports a self-consistent curated offline corpus of 12 engrams and 22 edges', () => {
    assert.equal(Object.isFrozen(OFFLINE_CURATED_ENGRAMS), true);
    assert.equal(Object.isFrozen(OFFLINE_CURATED_EDGES), true);
    assert.equal(OFFLINE_CURATED_ENGRAMS.length, 12);
    assert.equal(OFFLINE_CURATED_EDGES.length, 22);

    const ids = new Set(OFFLINE_CURATED_ENGRAMS.map((e) => e.id));
    assert.equal(ids.size, 12);

    for (const engram of OFFLINE_CURATED_ENGRAMS) {
      assert.equal(Object.isFrozen(engram), true);
      assert.ok(engram.text.length > 20);
      assert.ok(engram.importance >= 0 && engram.importance <= 1);
    }

    for (const edge of OFFLINE_CURATED_EDGES) {
      assert.ok(ids.has(edge.source), `missing source ${edge.source}`);
      assert.ok(ids.has(edge.target), `missing target ${edge.target}`);
      assert.notEqual(edge.source, edge.target);
      assert.ok(edge.weight > 0 && edge.weight <= 1);
    }
  });
});

describe('sha256Hex', () => {
  it('matches NIST FIPS 180-4 test vectors exactly', () => {
    assert.equal(
      sha256Hex(''),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    assert.equal(
      sha256Hex('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    assert.equal(
      sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('matches node:crypto across block boundaries and multi-byte UTF-8 sequences', () => {
    const samples = [
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(65),
      'a'.repeat(200),
      'caf\u00e9 \u0394w \u4e2d\u6587 \ud83e\udde0',
    ];
    for (const sample of samples) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
      assert.equal(sha256Hex(sample), expected);
    }
  });

  it('handles nullish, numeric, and unpaired surrogate inputs deterministically', () => {
    const emptyHash = sha256Hex('');
    assert.equal(sha256Hex(null), emptyHash);
    assert.equal(sha256Hex(undefined), emptyHash);
    assert.equal(sha256Hex(42), sha256Hex('42'));

    const unpaired = sha256Hex('\ud800x');
    assert.match(unpaired, /^[0-9a-f]{64}$/);
    assert.equal(unpaired, sha256Hex('\ufffdx'));
  });
});

describe('redactMemoryText and redactMemoryPayload', () => {
  it('redacts Linux, macOS, and Windows home directory paths to ~', () => {
    assert.equal(redactMemoryText('/home/demo/project/app.js'), '~/project/app.js');
    assert.equal(redactMemoryText('dir="/home/demo", next=(/Users/demo/docs)'), 'dir="~", next=(~/docs)');
    assert.equal(redactMemoryText('C:\\Users\\demo\\workspace\\notes.md'), '~\\workspace\\notes.md');
    assert.equal(redactMemoryText('/tmp/demo/file.log'), '/tmp/demo/file.log');
  });

  it('redacts dynamically assembled secret shapes and private key blocks', () => {
    assert.equal(redactMemoryText(`token=${makeSyntheticToken('openai')}`), 'token=[REDACTED_TOKEN]');
    assert.equal(redactMemoryText(`token=${makeSyntheticToken('github')}`), 'token=[REDACTED_TOKEN]');
    assert.equal(redactMemoryText(`token=${makeSyntheticToken('xai')}`), 'token=[REDACTED_TOKEN]');
    assert.equal(redactMemoryText(`token=${makeSyntheticToken('google')}`), 'token=[REDACTED_TOKEN]');

    const authRedacted = redactMemoryText(`Authorization: ${makeSyntheticToken('auth')}`);
    assert.ok(authRedacted.endsWith('[REDACTED_TOKEN]'));
    assert.equal(authRedacted.includes('0123456789abcdef'), false);

    const pemRedacted = redactMemoryText(`key:\n${makeSyntheticToken('pem')}\ndone`);
    assert.equal(pemRedacted, 'key:\n[REDACTED_PRIVATE_KEY]\ndone');
  });

  it('handles nullish input and recursively redacts nested payloads without mutation', () => {
    assert.equal(redactMemoryText(null), '');
    assert.equal(redactMemoryText(undefined), '');

    const input = {
      path: '/home/demo/vault',
      nested: {
        secret: makeSyntheticToken('github'),
        items: ['/Users/demo/a', 123, true, null],
      },
    };
    const out = redactMemoryPayload(input);
    assert.equal(out.path, '~/vault');
    assert.equal(out.nested.secret, '[REDACTED_TOKEN]');
    assert.deepEqual(out.nested.items, ['~/a', 123, true, null]);
    assert.equal(input.path, '/home/demo/vault');
  });
});

describe('resolveNeuromodulatorProfile', () => {
  it('resolves valid IDs case-insensitively and falls back to balanced', () => {
    assert.equal(resolveNeuromodulatorProfile('dopamine').id, 'dopamine');
    assert.equal(resolveNeuromodulatorProfile('  SEROTONIN  ').id, 'serotonin');
    assert.equal(resolveNeuromodulatorProfile('Acetylcholine').id, 'acetylcholine');
    assert.equal(resolveNeuromodulatorProfile('unknown-mod').id, 'balanced');
    assert.equal(resolveNeuromodulatorProfile('').id, 'balanced');
    assert.equal(resolveNeuromodulatorProfile(null).id, 'balanced');
    assert.equal(resolveNeuromodulatorProfile().id, 'balanced');
  });
});

describe('computeStdpDelta and sampleStdpCurve', () => {
  it('enforces strict neutral latency boundary at deltaTMs === 0', () => {
    const res = computeStdpDelta(0);
    assert.equal(res.ok, true);
    assert.equal(res.deltaTMs, 0);
    assert.equal(res.deltaW, 0);
    assert.equal(res.regime, 'NEUTRAL');
    assert.equal(res.initialWeight, 0.5);
    assert.equal(res.nextWeight, 0.5);
    assert.match(res.formula, /neutral latency boundary/i);
  });

  it('computes exact causal LTP and anti-causal LTD with neuromodulator scaling', () => {
    const ltp = computeStdpDelta(10, { neuromodulator: 'balanced', initialWeight: 0.2 });
    const expectedLtp = 0.85 * Math.exp(-10 / 16.8);
    assert.equal(ltp.ok, true);
    assert.equal(ltp.regime, 'LTP');
    assert.ok(Math.abs(ltp.deltaW - expectedLtp) < 1e-5);
    assert.ok(ltp.nextWeight > ltp.initialWeight);

    const ltd = computeStdpDelta(-15, { neuromodulator: 'balanced', initialWeight: 0.7 });
    const expectedLtd = -(0.45 * Math.exp(-15 / 33.7));
    assert.equal(ltd.ok, true);
    assert.equal(ltd.regime, 'LTD');
    assert.ok(Math.abs(ltd.deltaW - expectedLtd) < 1e-5);
    assert.ok(ltd.nextWeight < ltd.initialWeight);

    const dopamineLtp = computeStdpDelta(10, { neuromodulator: 'dopamine', initialWeight: 0.2 });
    assert.ok(dopamineLtp.deltaW > ltp.deltaW);
    assert.equal(dopamineLtp.effectiveAPlus, Number((0.85 * 1.45).toFixed(4)));

    const dopamineLtd = computeStdpDelta(-15, { neuromodulator: 'dopamine', initialWeight: 0.7 });
    assert.ok(Math.abs(dopamineLtd.deltaW) < Math.abs(ltd.deltaW));
  });

  it('clamps extreme deltaTMs to [-200, 200] and nextWeight to [wMin, wMax]', () => {
    const pos = computeStdpDelta(999, { initialWeight: 0.99, wMin: 0, wMax: 1 });
    assert.equal(pos.ok, true);
    assert.equal(pos.deltaTMs, 200);
    assert.ok(pos.nextWeight <= 1);

    const satHigh = computeStdpDelta(1, { initialWeight: 0.95, wMin: 0, wMax: 1 });
    assert.equal(satHigh.nextWeight, 1);

    const satLow = computeStdpDelta(-1, { initialWeight: 0.05, wMin: 0.02, wMax: 1 });
    assert.equal(satLow.nextWeight, 0.02);

    const neg = computeStdpDelta(-500);
    assert.equal(neg.deltaTMs, -200);
  });

  it('rejects non-finite deltaTMs and invalid STDP parameters', () => {
    assert.equal(computeStdpDelta(NaN).ok, false);
    assert.equal(computeStdpDelta(Infinity).ok, false);
    assert.equal(computeStdpDelta('invalid').ok, false);
    assert.equal(computeStdpDelta(10, { aPlus: 0 }).ok, false);
    assert.equal(computeStdpDelta(10, { aPlus: 6 }).ok, false);
    assert.equal(computeStdpDelta(10, { aMinus: -0.1 }).ok, false);
    assert.equal(computeStdpDelta(10, { tauPlusMs: 0 }).ok, false);
    assert.equal(computeStdpDelta(10, { tauPlusMs: 501 }).ok, false);
    assert.equal(computeStdpDelta(10, { tauMinusMs: 600 }).ok, false);
    assert.equal(computeStdpDelta(10, { initialWeight: NaN }).ok, false);
  });

  it('samples sorted curve points and always guarantees deltaTMs === 0', () => {
    const defaultCurve = sampleStdpCurve();
    assert.equal(defaultCurve.length, 41);
    assert.equal(defaultCurve[0].deltaTMs, -100);
    assert.equal(defaultCurve[defaultCurve.length - 1].deltaTMs, 100);

    const oddStepCurve = sampleStdpCurve({ stepMs: 7, neuromodulator: 'norepinephrine' });
    const zeroPt = oddStepCurve.find((p) => p.deltaTMs === 0);
    assert.deepEqual(zeroPt, { deltaTMs: 0, deltaW: 0, regime: 'NEUTRAL' });

    for (let i = 1; i < oddStepCurve.length; i += 1) {
      assert.ok(oddStepCurve[i].deltaTMs > oddStepCurve[i - 1].deltaTMs);
    }

    const clampedMin = sampleStdpCurve({ stepMs: 0.5 });
    assert.equal(clampedMin[1].deltaTMs - clampedMin[0].deltaTMs, 2);

    const clampedMax = sampleStdpCurve({ stepMs: 100 });
    assert.equal(clampedMax[1].deltaTMs - clampedMax[0].deltaTMs, 25);
  });
});

describe('computeEbbinghausRetention and sampleRetentionCurve', () => {
  it('computes retention, spacing boost, half-life, and neuromodulator modulation', () => {
    const t0 = computeEbbinghausRetention({ ageHours: 0, stabilityHours: 72, accessCount: 1 });
    assert.equal(t0.ok, true);
    assert.equal(t0.retention, 1);
    assert.equal(t0.retentionPct, 100);

    const half = computeEbbinghausRetention({
      ageHours: t0.halfLifeHours,
      stabilityHours: 72,
      accessCount: 1,
    });
    assert.ok(Math.abs(half.retention - 0.5) < 0.002);

    const lowAccess = computeEbbinghausRetention({ ageHours: 48, stabilityHours: 72, accessCount: 0 });
    const highAccess = computeEbbinghausRetention({ ageHours: 48, stabilityHours: 72, accessCount: 15 });
    assert.ok(highAccess.effectiveStabilityHours > lowAccess.effectiveStabilityHours);
    assert.ok(highAccess.retention > lowAccess.retention);

    const balanced = computeEbbinghausRetention({ ageHours: 48, stabilityHours: 72, neuromodulator: 'balanced' });
    const serotonin = computeEbbinghausRetention({ ageHours: 48, stabilityHours: 72, neuromodulator: 'serotonin' });
    assert.ok(serotonin.effectiveStabilityHours > balanced.effectiveStabilityHours);
    assert.ok(serotonin.retention > balanced.retention);
  });

  it('rejects invalid retention parameters', () => {
    assert.equal(computeEbbinghausRetention({ ageHours: -1 }).ok, false);
    assert.equal(computeEbbinghausRetention({ stabilityHours: 0 }).ok, false);
    assert.equal(computeEbbinghausRetention({ stabilityHours: -10 }).ok, false);
    assert.equal(computeEbbinghausRetention({ accessCount: -2 }).ok, false);
    assert.equal(computeEbbinghausRetention({ ageHours: NaN }).ok, false);
  });

  it('samples 25 monotonically non-increasing points and clamps maxHours to [24, 720]', () => {
    const pts = sampleRetentionCurve({ maxHours: 168, stabilityHours: 48 });
    assert.equal(pts.length, 25);
    assert.equal(pts[0].ageHours, 0);
    assert.equal(pts[0].retention, 1);
    assert.equal(pts[24].ageHours, 168);

    for (let i = 1; i < pts.length; i += 1) {
      assert.ok(pts[i].ageHours > pts[i - 1].ageHours);
      assert.ok(pts[i].retention <= pts[i - 1].retention);
    }

    assert.equal(sampleRetentionCurve({ maxHours: 4 })[24].ageHours, 24);
    assert.equal(sampleRetentionCurve({ maxHours: 5000 })[24].ageHours, 720);
  });
});

describe('tokenizeText, buildHashedNgramVector, and cosineSimilarity', () => {
  it('tokenizes text by splitting delimiters and removing stopwords and 1-char tokens', () => {
    const tokens = tokenizeText('The STDP/CA3-CA1_loopback:8094 is for a fast recall!');
    assert.deepEqual(tokens, ['stdp', 'ca3', 'ca1', 'loopback', '8094', 'is', 'fast', 'recall']);
    assert.deepEqual(tokenizeText(''), []);
    assert.deepEqual(tokenizeText('a b the and for'), []);
    assert.deepEqual(tokenizeText(null), []);
  });

  it('builds deterministic unit-length 96D vectors and computes bounded cosine similarity', () => {
    const v1 = buildHashedNgramVector('hebbian stdp plasticity');
    const v2 = buildHashedNgramVector('hebbian stdp plasticity');
    const v3 = buildHashedNgramVector('sqlite wal storage');
    const vEmpty = buildHashedNgramVector('the and');

    assert.equal(v1 instanceof Float64Array, true);
    assert.equal(v1.length, 96);
    assert.deepEqual(Array.from(v1), Array.from(v2));

    let normSq = 0;
    for (let i = 0; i < v1.length; i += 1) normSq += v1[i] * v1[i];
    assert.ok(Math.abs(Math.sqrt(normSq) - 1.0) < 1e-9);

    assert.equal(cosineSimilarity(v1, v2), 1);
    assert.ok(cosineSimilarity(v1, v3) < 1);
    assert.equal(cosineSimilarity(vEmpty, v1), 0);
    assert.equal(cosineSimilarity(null, v1), 0);
    assert.equal(cosineSimilarity(new Float64Array(4), new Float64Array(8)), 0);

    const pos = new Float64Array([1, 0]);
    const neg = new Float64Array([-1, 0]);
    assert.equal(cosineSimilarity(pos, neg), 0);
  });
});

describe('runHybridRecall', () => {
  it('ranks domain-matching engrams highest using BM25 + cosine + salience', () => {
    const res = runHybridRecall(OFFLINE_CURATED_ENGRAMS, {
      query: 'sqlite wal zero-egress storage',
      limit: 5,
    });

    assert.equal(res.corpusSize, 12);
    assert.equal(res.results.length, 5);
    assert.equal(res.results[0].id, 'engram-sqlite-wal-03');
    assert.equal(res.results[0].bm25Score, 1);
    assert.ok(res.results[0].matchedTerms.includes('sqlite'));
    assert.ok(res.results[0].matchedTerms.includes('wal'));
    assert.ok(res.avgDocLength > 0);
  });

  it('falls back cleanly on empty query, zero weights, non-array input, and limit bounds', () => {
    const emptyQ = runHybridRecall(OFFLINE_CURATED_ENGRAMS, { query: '   ', limit: 3 });
    assert.equal(emptyQ.query, '');
    assert.deepEqual(emptyQ.queryTokens, []);
    assert.equal(emptyQ.results.length, 3);
    for (const item of emptyQ.results) {
      assert.equal(item.bm25Score, 0);
      assert.equal(item.cosineScore, 0);
      assert.equal(item.compositeScore, item.salienceScore);
    }

    const zeroW = runHybridRecall(OFFLINE_CURATED_ENGRAMS, {
      query: 'stdp',
      weights: { bm25: 0, cosine: -5, salience: 0 },
    });
    assert.deepEqual(zeroW.weights, { bm25: 0.4, cosine: 0.35, salience: 0.25 });

    const customW = runHybridRecall(OFFLINE_CURATED_ENGRAMS, {
      query: 'stdp',
      weights: { bm25: 2, cosine: 2, salience: 0 },
    });
    assert.deepEqual(customW.weights, { bm25: 0.5, cosine: 0.5, salience: 0 });

    const emptyCorpus = runHybridRecall(null, { query: 'stdp', limit: 100 });
    assert.equal(emptyCorpus.corpusSize, 0);
    assert.deepEqual(emptyCorpus.results, []);
  });
});

describe('buildDeterministicGraphLayout and computeAssociativeTrace', () => {
  it('lays out nodes deterministically inside viewport bounds and filters invalid edges', () => {
    const rawNodes = [
      { id: 'n-a', label: 'Node at /home/demo/a', category: 'architecture', importance: 0.9, tags: ['/home/demo/t'] },
      { id: 'n-b', label: 'Node B', category: 'semantic', importance: 0.6 },
      { id: 'n-c', label: 'Node C', category: 'custom_unknown_cat', importance: 0.3 },
    ];
    const rawEdges = [
      { source: 'n-a', target: 'n-b', weight: 0.85 },
      { source: 'n-b', target: 'n-a', weight: 0.2 }, // duplicate undirected
      { source: 'n-a', target: 'n-a', weight: 0.9 }, // self-loop
      { source: 'n-a', target: 'missing', weight: 0.9 }, // missing target
      { source: 'n-b', target: 'n-c', weight: 0.5 },
    ];

    const layout1 = buildDeterministicGraphLayout(rawNodes, rawEdges);
    const layout2 = buildDeterministicGraphLayout(rawNodes, rawEdges);
    assert.deepEqual(layout1, layout2);
    assert.equal(layout1.nodes.length, 3);
    assert.equal(layout1.edges.length, 2);

    assert.equal(layout1.nodes[0].label, 'Node at ~/a');
    assert.deepEqual(layout1.nodes[0].tags, ['~/t']);
    assert.equal(layout1.nodes[0].degree, 1);
    assert.equal(layout1.nodes[1].degree, 2);
    assert.equal(layout1.nodes[2].degree, 1);

    for (const node of layout1.nodes) {
      assert.ok(node.x >= 36 && node.x <= 604);
      assert.ok(node.y >= 28 && node.y <= 312);
    }
  });

  it('caps nodes at 48 and edges at 120', () => {
    const manyNodes = Array.from({ length: 60 }, (_, i) => ({ id: `node-${i}` }));
    const manyEdges = [];
    for (let i = 0; i < 48; i += 1) {
      for (let j = i + 1; j < 48 && manyEdges.length < 150; j += 1) {
        manyEdges.push({ source: `node-${i}`, target: `node-${j}`, weight: 0.5 });
      }
    }
    const layout = buildDeterministicGraphLayout(manyNodes, manyEdges);
    assert.equal(layout.nodes.length, 48);
    assert.equal(layout.edges.length, 120);
  });

  it('traces multi-hop associative activation and handles empty graphs', () => {
    const emptyTrace = computeAssociativeTrace({ nodes: [], edges: [] });
    assert.equal(emptyTrace.seedId, null);
    assert.equal(emptyTrace.totalActivated, 0);
    assert.equal(emptyTrace.ca3Coherence, 0);

    const layout = buildDeterministicGraphLayout(
      [
        { id: 'a', label: 'A', importance: 0.9 },
        { id: 'b', label: 'B', importance: 0.7 },
        { id: 'c', label: 'C', importance: 0.6 },
        { id: 'd', label: 'D', importance: 0.5 },
      ],
      [
        { source: 'a', target: 'b', weight: 0.9 },
        { source: 'b', target: 'c', weight: 0.8 },
        { source: 'c', target: 'd', weight: 0.05 }, // below minWeight 0.1
      ],
    );

    const trace1 = computeAssociativeTrace(layout, { seedNodeId: 'a', maxHops: 1, minWeight: 0.1 });
    assert.equal(trace1.seedId, 'a');
    assert.equal(trace1.maxHops, 1);
    assert.deepEqual(trace1.nodes.map((n) => n.id), ['a', 'b']);
    assert.equal(trace1.nodes[0].activation, 1);
    assert.ok(trace1.ca3Coherence > 0);

    const trace2 = computeAssociativeTrace(layout, { seedNodeId: 'a', maxHops: 3, minWeight: 0.1 });
    assert.deepEqual(trace2.nodes.map((n) => n.id), ['a', 'b', 'c']);
    assert.equal(trace2.nodes[2].hop, 2);

    // Fallback seed selection when seedNodeId does not exist picks highest degree hub ('b')
    const autoSeed = computeAssociativeTrace(layout, { seedNodeId: 'nonexistent', maxHops: 2 });
    assert.equal(autoSeed.seedId, 'b');
  });
});

describe('normalizeNetrunnerMemorySnapshot and buildOfflineNetrunnerMemorySnapshot', () => {
  it('builds a deterministic offline fallback snapshot with valid SHA-256 receipt', () => {
    const s1 = buildOfflineNetrunnerMemorySnapshot();
    const s2 = buildOfflineNetrunnerMemorySnapshot();
    assert.deepEqual(s1, s2);
    assert.equal(s1.ok, true);
    assert.equal(s1.mode, 'BROWSER_OFFLINE_FALLBACK');
    assert.equal(s1.readOnly, true);
    assert.equal(s1.daemonOnline, false);
    assert.equal(s1.summary.totalMemories, 12);
    assert.equal(s1.summary.totalSynapses, 22);
    assert.equal(s1.engrams.length, 12);
    assert.equal(s1.graph.edges.length, 22);
    assert.match(s1.receiptSha256, /^[0-9a-f]{64}$/);
    assert.ok(typeof s1.offlineNotice === 'string' && s1.offlineNotice.length > 0);
  });

  it('normalizes live daemon payloads, redacts paths/tokens, and supports graph links alias', () => {
    const checkedAt = '2026-12-01T12:00:00.000Z';
    const createdTwoHoursAgo = Date.parse(checkedAt) / 1000 - 7200;
    const snap = normalizeNetrunnerMemorySnapshot({
      mode: 'LIVE_LOOPBACK',
      checkedAt,
      health: { status: 'ok', service: 'neuro-memory-daemon', version: '1.2.3' },
      stats: {
        total_memories: 100,
        total_synapses: 250,
        synaptic_density: 2.5,
        working_memory_usage: 7,
        average_importance: 0.812,
        average_accesses: 4.5,
        categories: { architecture: 60, procedural: 40, empty_cat: 0 },
      },
      memories: {
        memories: [
          {
            id: 'live-01',
            category: 'architecture',
            text: `Loaded from /home/demo/repo with ${makeSyntheticToken('openai')}`,
            tags: ['live', '/Users/demo/tag'],
            importance: 0.9,
            access_count: 5,
            created_at: createdTwoHoursAgo,
            synapses: { 'live-02': 0.8, 'live-03': 0.6 },
          },
          {
            id: 'live-02',
            category: 'procedural',
            content: 'Fallback content field works',
            importance: 0.7,
            accessCount: 2,
          },
        ],
      },
      graph: {
        nodes: [
          { id: 'live-01', label: 'Live 01 /home/demo', category: 'architecture', importance: 0.9 },
          { id: 'live-02', label: 'Live 02', category: 'procedural', importance: 0.7 },
        ],
        links: [{ source: 'live-01', target: 'live-02', weight: 0.8 }],
        total_nodes: 100,
        total_edges: 250,
      },
      probes: {
        health: { online: true, httpStatus: 200, latencyMs: 3 },
        stats: { online: true, httpStatus: 200, latencyMs: 4 },
      },
    });

    assert.equal(snap.daemonOnline, true);
    assert.equal(snap.health.online, true);
    assert.equal(snap.health.version, '1.2.3');
    assert.equal(snap.summary.totalMemories, 100);
    assert.equal(snap.summary.totalSynapses, 250);
    assert.equal(snap.summary.workingMemoryUsage, 7);
    assert.equal(snap.summary.totalGraphNodes, 100);
    assert.equal(snap.categories.length, 2);
    assert.equal(snap.engrams[0].ageHours, 2);
    assert.equal(snap.engrams[0].synapseCount, 2);
    assert.equal(snap.engrams[0].text, 'Loaded from ~/repo with [REDACTED_TOKEN]');
    assert.deepEqual(snap.engrams[0].tags, ['live', '~/tag']);
    assert.equal(snap.engrams[1].text, 'Fallback content field works');
    assert.equal(snap.graph.edges.length, 1);
    assert.equal(snap.probes.health.httpStatus, 200);
    assert.match(snap.receiptSha256, /^[0-9a-f]{64}$/);
  });
});

describe('evaluateNetrunnerMemory', () => {
  it('rejects non-object payloads and propagates STDP and retention validation errors', () => {
    assert.equal(evaluateNetrunnerMemory(null).ok, false);
    assert.equal(evaluateNetrunnerMemory([]).ok, false);
    assert.equal(evaluateNetrunnerMemory('text').ok, false);
    assert.equal(evaluateNetrunnerMemory({ deltaTMs: NaN }).ok, false);
    assert.equal(evaluateNetrunnerMemory({ stabilityHours: 0 }).ok, false);
  });

  it('produces deterministic evaluation with custom engrams, redaction, and deltaWAtZero === 0', () => {
    const input = {
      deltaTMs: 14,
      neuromodulator: 'dopamine',
      ageHours: 10,
      stabilityHours: 80,
      accessCount: 4,
      query: 'stdp /home/demo/secret',
      maxHops: 2,
      engrams: [
        {
          id: 'custom-stdp',
          category: 'architecture',
          text: 'Custom STDP plasticity rule at /home/demo/src',
          tags: ['stdp', 'custom'],
          importance: 0.92,
          accessCount: 6,
          ageHours: 3,
        },
        {
          id: 'custom-other',
          category: 'episodic',
          text: 'Unrelated telemetry note',
          importance: 0.4,
        },
      ],
    };

    const e1 = evaluateNetrunnerMemory(input);
    const e2 = evaluateNetrunnerMemory(input);
    assert.deepEqual(e1, e2);
    assert.equal(e1.ok, true);
    assert.equal(e1.readOnly, true);
    assert.equal(e1.deltaWAtZero, 0);
    assert.equal(e1.recall.query, 'stdp ~/secret');
    assert.equal(e1.recall.results[0].id, 'custom-stdp');
    assert.equal(e1.recall.results[0].text, 'Custom STDP plasticity rule at ~/src');
    assert.ok(e1.stdpCurveSample.some((pt) => pt.deltaTMs === 0 && pt.deltaW === 0));
    assert.match(e1.receiptSha256, /^[0-9a-f]{64}$/);
  });
});

describe('synthesizeMemoryPlaybooks', () => {
  it('generates 8 read-only playbooks with shell-safe quoting, redaction, and clamped limits', () => {
    const playbooks = synthesizeMemoryPlaybooks({
      query: "it's /home/demo\nline2",
      limit: 999,
    });

    assert.equal(playbooks.length, 8);
    const ids = playbooks.map((p) => p.id);
    assert.deepEqual(ids, [
      'zoth-open',
      'daemon-health',
      'daemon-stats',
      'daemon-memories',
      'studio-bridge',
      'studio-eval',
      'daemon-serve',
      'daemon-query-url',
    ]);

    const memCmd = playbooks.find((p) => p.id === 'daemon-memories').command;
    assert.ok(memCmd.includes(`http://${LOOPBACK_HOST}:8094/api/memories?limit=50`));

    const evalCmd = playbooks.find((p) => p.id === 'studio-eval').command;
    assert.equal(evalCmd.includes('/home/demo'), false);
    assert.equal(evalCmd.includes('\n'), false);
    assert.ok(evalCmd.includes("'\\''"));
  });
});

describe('escapeCsvFormulaCell and formatNetrunnerMemoryExports', () => {
  it('neutralizes spreadsheet formula prefixes, escapes quotes/commas, and redacts paths', () => {
    assert.equal(escapeCsvFormulaCell('=CMD()'), "'=CMD()");
    assert.equal(escapeCsvFormulaCell('+1+2'), "'+1+2");
    assert.equal(escapeCsvFormulaCell('-42'), "'-42");
    assert.equal(escapeCsvFormulaCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(escapeCsvFormulaCell('\tleading'), "'\tleading");
    assert.equal(escapeCsvFormulaCell('a, "b"\nc'), '"a, ""b"" c"');
    assert.equal(escapeCsvFormulaCell('/home/demo/doc'), '~/doc');
    assert.equal(escapeCsvFormulaCell(null), '');
  });

  it('produces synchronized JSON, Markdown, and formula-safe CSV exports with matching SHA-256 receipt', () => {
    const snap = buildOfflineNetrunnerMemorySnapshot();
    const evalRes = evaluateNetrunnerMemory({
      query: 'formula test',
      engrams: [
        {
          id: 'csv-1',
          category: 'security_chain',
          text: '=HYPERLINK("http://example.invalid") at /home/demo/x',
          tags: ['=tag', 'safe,tag'],
          importance: 0.9,
        },
      ],
    }, snap);
    const playbooks = synthesizeMemoryPlaybooks({ query: 'formula test', limit: 5 });

    const exp = formatNetrunnerMemoryExports(snap, evalRes, playbooks);
    assert.match(exp.receiptSha256, /^[0-9a-f]{64}$/);

    const parsedJson = JSON.parse(exp.json);
    assert.equal(parsedJson.receiptSha256, exp.receiptSha256);
    assert.equal(parsedJson.readOnly, true);
    assert.equal(parsedJson.schemaVersion, NETRUNNER_MEMORY_SCHEMA_VERSION);
    assert.equal(parsedJson.playbooks.length, 8);

    assert.ok(exp.markdown.includes(exp.receiptSha256));
    assert.ok(exp.markdown.includes('## Hybrid Recall Results'));
    assert.ok(exp.markdown.includes(`${LOOPBACK_HOST}:8094`));

    const csvLines = exp.csv.split('\n');
    assert.equal(csvLines.length, 2);
    assert.ok(csvLines[0].startsWith('rank,id,category,composite_score'));
    assert.ok(csvLines[1].includes("'=HYPERLINK("));
    assert.equal(csvLines[1].includes('/home/demo'), false);

    // Default-args export invocation works cleanly
    const defaultExp = formatNetrunnerMemoryExports();
    assert.match(defaultExp.receiptSha256, /^[0-9a-f]{64}$/);
  });
});

describe('parseNetrunnerDeepLink and buildNetrunnerDeepLink', () => {
  it('parses valid tab and hops parameters and rejects out-of-range values', () => {
    assert.deepEqual(parseNetrunnerDeepLink(''), { tab: 0, hops: 2 });
    assert.deepEqual(parseNetrunnerDeepLink(null), { tab: 0, hops: 2 });
    assert.deepEqual(parseNetrunnerDeepLink('?tab=2&hops=3'), { tab: 2, hops: 3 });
    assert.deepEqual(parseNetrunnerDeepLink('tab=3&hops=1'), { tab: 3, hops: 1 });
    assert.deepEqual(parseNetrunnerDeepLink('?tab=-1&hops=99'), { tab: 0, hops: 2 });
    assert.deepEqual(parseNetrunnerDeepLink('?tab=4&hops=0'), { tab: 0, hops: 2 });
    assert.deepEqual(parseNetrunnerDeepLink('?tab=abc&hops=xyz'), { tab: 0, hops: 2 });
  });

  it('builds minimal canonical deep links omitting defaults and round-trips cleanly', () => {
    assert.equal(
      buildNetrunnerDeepLink('https://zoth.nullai.tech', '/tools/netrunner-memory', { tab: 0, hops: 2 }),
      'https://zoth.nullai.tech/tools/netrunner-memory',
    );
    assert.equal(
      buildNetrunnerDeepLink('https://zoth.nullai.tech', '/tools/netrunner-memory', { tab: 2, hops: 3 }),
      'https://zoth.nullai.tech/tools/netrunner-memory?tab=2&hops=3',
    );
    assert.equal(
      buildNetrunnerDeepLink('', '/tools/netrunner-memory', { tab: 9, hops: 1 }),
      '/tools/netrunner-memory?hops=1',
    );

    for (let tab = 0; tab < NETRUNNER_TAB_COUNT; tab += 1) {
      for (const hops of NETRUNNER_HOPS) {
        const url = buildNetrunnerDeepLink('https://zoth.nullai.tech', '/tools/netrunner-memory', { tab, hops });
        const qs = url.includes('?') ? url.slice(url.indexOf('?')) : '';
        assert.deepEqual(parseNetrunnerDeepLink(qs), { tab, hops });
      }
    }
  });
});
