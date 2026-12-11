import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MATCH_ENGINE_VERSION,
  MAX_MATCHES,
  extractMatches,
  buildHighlightSegments,
  normalizeSpans,
  auditReDoS,
} from '../src/utils/regexDroidEngine.js';

const buildDemoToken = (id) => ['demo', 'tok', id].join('_');
const DEMO_PATH_A = '/tmp/demo/logs/app.log';
const DEMO_PATH_B = '/home/demo/workspace/report.txt';

test('exported constants match specification', () => {
  assert.equal(MATCH_ENGINE_VERSION, '1.0.0');
  assert.equal(typeof MATCH_ENGINE_VERSION, 'string');
  assert.equal(MAX_MATCHES, 1000);
  assert.equal(Number.isInteger(MAX_MATCHES), true);
  assert.ok(MAX_MATCHES > 0);
});

test('extractMatches extracts all global matches with accurate indices, spans, and timing', () => {
  const tokenA = buildDemoToken('01');
  const tokenB = buildDemoToken('02');
  const payload = `entry ${tokenA} -> ${tokenB} done`;

  const result = extractMatches('demo_tok_(\\d+)', 'g', payload);
  assert.equal(result.error, null);
  assert.match(result.execTimeMs, /^\d+\.\d{3}$/);
  assert.ok(Number(result.execTimeMs) >= 0);

  assert.equal(result.matches.length, 2);
  assert.deepEqual(result.matches[0], {
    text: tokenA,
    index: 6,
    span: [6, 6 + tokenA.length],
    groups: ['01'],
    groupCount: 1,
  });
  assert.deepEqual(result.matches[1], {
    text: tokenB,
    index: 21,
    span: [21, 21 + tokenB.length],
    groups: ['02'],
    groupCount: 1,
  });
});

test('extractMatches returns only the first match when global flag is omitted', () => {
  const result = extractMatches('\\d+', '', 'alpha 10 beta 20 gamma 30');
  assert.equal(result.error, null);
  assert.deepEqual(result.matches, [
    {
      text: '10',
      index: 6,
      span: [6, 8],
      groups: [],
      groupCount: 0,
    },
  ]);

  const empty = extractMatches('zzz', '', 'alpha beta gamma');
  assert.equal(empty.error, null);
  assert.deepEqual(empty.matches, []);
});

test('extractMatches preserves capture groups, optional unmatched groups, empty groups, and non-capturing groups', () => {
  const text = `${DEMO_PATH_A} ${DEMO_PATH_B}`;
  const result = extractMatches(
    '(?:\\/tmp|\\/home)\\/demo\\/([a-z]+)(?:\\/(logs))?\\/([a-z]+)\\.([a-z]+)()$',
    'gm',
    `${DEMO_PATH_A}\n${DEMO_PATH_B}`,
  );
  assert.equal(result.error, null);
  assert.equal(result.matches.length, 2);

  assert.deepEqual(result.matches[0], {
    text: DEMO_PATH_A,
    index: 0,
    span: [0, DEMO_PATH_A.length],
    groups: ['logs', null, 'app', 'log', ''],
    groupCount: 5,
  });
  // Optional unmatched capture group maps to null while matched empty group stays ''
  assert.equal(result.matches[0].groups[1], null);
  assert.equal(result.matches[0].groups[4], '');

  const secondOffset = DEMO_PATH_A.length + 1;
  assert.deepEqual(result.matches[1], {
    text: DEMO_PATH_B,
    index: secondOffset,
    span: [secondOffset, secondOffset + DEMO_PATH_B.length],
    groups: ['workspace', null, 'report', 'txt', ''],
    groupCount: 5,
  });
  assert.ok(text.includes(DEMO_PATH_A));
});

test('extractMatches supports case-insensitive, multiline, dotAll, unicode, and named groups', () => {
  const ci = extractMatches('metric', 'gi', 'METRIC and metric');
  assert.equal(ci.error, null);
  assert.deepEqual(
    ci.matches.map((m) => [m.text, m.span]),
    [
      ['METRIC', [0, 6]],
      ['metric', [11, 17]],
    ],
  );

  const ml = extractMatches('^item-(\\d+)$', 'gm', 'item-1\nskip\nitem-2');
  assert.equal(ml.error, null);
  assert.deepEqual(
    ml.matches.map((m) => ({ text: m.text, groups: m.groups })),
    [
      { text: 'item-1', groups: ['1'] },
      { text: 'item-2', groups: ['2'] },
    ],
  );

  const dotAll = extractMatches('START(.*)END', 's', 'START\nline\nEND');
  assert.equal(dotAll.error, null);
  assert.equal(dotAll.matches.length, 1);
  assert.deepEqual(dotAll.matches[0].groups, ['\nline\n']);

  const named = extractMatches('(?<major>\\d+)\\.(?<minor>\\d+)', 'u', 'release 2.7');
  assert.equal(named.error, null);
  assert.deepEqual(named.matches, [
    {
      text: '2.7',
      index: 8,
      span: [8, 11],
      groups: ['2', '7'],
      groupCount: 2,
    },
  ]);
});

test('extractMatches guards against infinite loops on zero-width global matches', () => {
  const emptyPattern = extractMatches('', 'g', 'ab');
  assert.equal(emptyPattern.error, null);
  assert.deepEqual(
    emptyPattern.matches.map((m) => ({ text: m.text, index: m.index, span: m.span })),
    [
      { text: '', index: 0, span: [0, 0] },
      { text: '', index: 1, span: [1, 1] },
      { text: '', index: 2, span: [2, 2] },
    ],
  );

  const lookahead = extractMatches('(?=\\d)', 'g', 'a1b2');
  assert.equal(lookahead.error, null);
  assert.deepEqual(
    lookahead.matches.map((m) => m.span),
    [
      [1, 1],
      [3, 3],
    ],
  );

  const star = extractMatches('a*', 'g', 'ba');
  assert.equal(star.error, null);
  assert.deepEqual(
    star.matches.map((m) => ({ text: m.text, span: m.span })),
    [
      { text: '', span: [0, 0] },
      { text: 'a', span: [1, 2] },
      { text: '', span: [2, 2] },
    ],
  );
});

test('extractMatches enforces default MAX_MATCHES and custom maxMatches caps', () => {
  const repeated = 'x'.repeat(MAX_MATCHES + 250);
  const cappedDefault = extractMatches('x', 'g', repeated);
  assert.equal(cappedDefault.error, null);
  assert.equal(cappedDefault.matches.length, MAX_MATCHES);
  assert.equal(cappedDefault.matches[0].index, 0);
  assert.equal(cappedDefault.matches[MAX_MATCHES - 1].index, MAX_MATCHES - 1);

  const cappedCustom = extractMatches('x', 'g', 'xxxxxxxxxx', 3);
  assert.equal(cappedCustom.error, null);
  assert.equal(cappedCustom.matches.length, 3);
  assert.deepEqual(
    cappedCustom.matches.map((m) => m.index),
    [0, 1, 2],
  );

  const cappedZero = extractMatches('x', 'g', 'xxxx', 0);
  assert.equal(cappedZero.error, null);
  assert.deepEqual(cappedZero.matches, []);
});

test('extractMatches returns structured errors for invalid regex syntax or flags without throwing', () => {
  const invalidPatterns = ['[unclosed', '(missing', '*leading', '(?invalid)'];
  for (const bad of invalidPatterns) {
    const res = extractMatches(bad, 'g', 'sample text');
    assert.deepEqual(res.matches, []);
    assert.equal(typeof res.error, 'string');
    assert.ok(res.error.length > 0);
    assert.match(res.execTimeMs, /^\d+\.\d{3}$/);
  }

  for (const badFlags of ['z', 'gg', null, undefined]) {
    const res = extractMatches('abc', badFlags, 'abc');
    assert.deepEqual(res.matches, []);
    assert.equal(typeof res.error, 'string');
    assert.ok(res.error.length > 0);
    assert.match(res.execTimeMs, /^\d+\.\d{3}$/);
  }
});

test('normalizeSpans filters invalid entries, clamps bounds, sorts, and merges overlapping or adjacent spans', () => {
  assert.deepEqual(normalizeSpans(null, 10), []);
  assert.deepEqual(normalizeSpans(undefined, 10), []);
  assert.deepEqual(normalizeSpans([], 10), []);

  const input = [
    [12, 15],
    [2, 5],
    [4, 8],
    [8, 10], // adjacent to [2, 8] -> merges to [2, 10]
    [3, 6],  // nested inside [2, 10]
    [-4, 1], // clamped to [0, 1]
    [14, 99], // clamped to [14, 20] and overlaps [12, 15] -> [12, 20]
    [5, 5],  // zero-width -> dropped
    [9, 3],  // inverted -> dropped
    [NaN, 4],
    [0, Infinity],
    [-Infinity, 2],
    ['1', '3'],
    [1],
    [1, 2, 3],
    null,
    'bad',
  ];
  const snapshot = structuredClone(input);

  const normalized = normalizeSpans(input, 20);
  assert.deepEqual(normalized, [
    [0, 1],
    [2, 10],
    [12, 20],
  ]);
  // Input array is not mutated
  assert.deepEqual(input, snapshot);
});

test('buildHighlightSegments handles empty text, no spans, full match, edges, and merged spans', () => {
  assert.deepEqual(buildHighlightSegments('', []), []);
  assert.deepEqual(buildHighlightSegments('', [[0, 0]]), []);
  assert.deepEqual(buildHighlightSegments('hello', []), [{ text: 'hello', matched: false }]);
  assert.deepEqual(buildHighlightSegments('hello', null), [{ text: 'hello', matched: false }]);
  assert.deepEqual(buildHighlightSegments('hello', [[2, 2], [4, 1]]), [
    { text: 'hello', matched: false },
  ]);

  // Full string match
  assert.deepEqual(buildHighlightSegments('hello', [[0, 5]]), [
    { text: 'hello', matched: true },
  ]);

  // Leading and trailing matches without empty plain segments
  assert.deepEqual(
    buildHighlightSegments('alpha-beta-gamma', [
      [0, 5],
      [11, 16],
    ]),
    [
      { text: 'alpha', matched: true },
      { text: '-beta-', matched: false },
      { text: 'gamma', matched: true },
    ],
  );

  // Overlapping, adjacent, and unsorted spans merge cleanly and reconstruct original text
  const text = '0123456789';
  const segments = buildHighlightSegments(text, [
    [7, 9],
    [2, 4],
    [4, 6],
    [3, 5],
  ]);
  assert.deepEqual(segments, [
    { text: '01', matched: false },
    { text: '2345', matched: true },
    { text: '6', matched: false },
    { text: '78', matched: true },
    { text: '9', matched: false },
  ]);
  assert.equal(segments.map((s) => s.text).join(''), text);
  assert.ok(segments.every((s) => s.text.length > 0 && typeof s.matched === 'boolean'));
});

test('extractMatches and buildHighlightSegments compose cleanly end-to-end', () => {
  const tokenA = buildDemoToken('10');
  const tokenB = buildDemoToken('20');
  const text = `prefix:${tokenA}|middle|${tokenB}:suffix`;

  const { matches, error } = extractMatches('demo_tok_\\d+', 'g', text);
  assert.equal(error, null);
  const segments = buildHighlightSegments(
    text,
    matches.map((m) => m.span),
  );
  assert.deepEqual(segments, [
    { text: 'prefix:', matched: false },
    { text: tokenA, matched: true },
    { text: '|middle|', matched: false },
    { text: tokenB, matched: true },
    { text: ':suffix', matched: false },
  ]);
  assert.equal(segments.map((s) => s.text).join(''), text);

  // Zero-width matches produce no empty highlighted segments
  const zw = extractMatches('(?=\\d)', 'g', 'a1b2');
  assert.equal(zw.error, null);
  assert.deepEqual(
    buildHighlightSegments('a1b2', zw.matches.map((m) => m.span)),
    [{ text: 'a1b2', matched: false }],
  );
});

test('auditReDoS detects CRITICAL nested quantifier patterns', () => {
  for (const pattern of ['(a+)+', '(x+)*', '([a-z]+)+', '(\\w+)*', '(a*b+)+']) {
    const report = auditReDoS(pattern);
    assert.deepEqual(report, {
      severity: 'CRITICAL',
      name: 'Nested Quantifier Exponential Backtracking',
      description:
        'A quantified group contains inner quantifiers (e.g. (a+)+ or (x+)*). Backtracking branches explode exponentially on failure.',
      complexityOrder: 'O(2^N)',
      vulnerabilityScore: 95,
      remediation: 'Flatten inner expressions or eliminate overlapping repetition.',
      isVulnerable: true,
    });
  }
});

test('auditReDoS detects HIGH overlapping alternation inside quantifier', () => {
  for (const pattern of ['(a|a)+', '(ab|abc)*', '(\\w|a)+', '(foo|foobar)+']) {
    const report = auditReDoS(pattern);
    assert.deepEqual(report, {
      severity: 'HIGH',
      name: 'Overlapping Alternation inside Quantifier',
      description:
        'Alternation branches inside a repeated group match identical characters, causing combinatorial backtracking.',
      complexityOrder: 'O(2^N)',
      vulnerabilityScore: 80,
      remediation: 'Ensure branches are mutually exclusive or consolidate into a single character class.',
      isVulnerable: true,
    });
  }
});

test('auditReDoS detects MEDIUM multiple unanchored greedy wildcards', () => {
  for (const pattern of ['.*foo.*', '^.*:.*$', '.*.*']) {
    const report = auditReDoS(pattern);
    assert.deepEqual(report, {
      severity: 'MEDIUM',
      name: 'Multiple Unanchored Greedy Wildcards',
      description:
        'Multiple .* greedy wildcards create quadratic backtracking when scanning multiline payloads.',
      complexityOrder: 'O(N^2)',
      vulnerabilityScore: 55,
      remediation: 'Replace greedy .* with negated character classes (e.g. [^\\n]*) or non-greedy .*?.',
      isVulnerable: true,
    });
  }
});

test('auditReDoS prioritizes higher-severity vulnerabilities deterministically', () => {
  // Triggers nested quantifier + multiple .* -> CRITICAL wins
  const critOverMed = auditReDoS('.*(a+)+.*');
  assert.equal(critOverMed.severity, 'CRITICAL');
  assert.equal(critOverMed.vulnerabilityScore, 95);

  // Triggers nested quantifier inside alternation + alternation -> CRITICAL wins
  const critOverHigh = auditReDoS('(a+|ab)+');
  assert.equal(critOverHigh.severity, 'CRITICAL');
  assert.equal(critOverHigh.vulnerabilityScore, 95);

  // Triggers overlapping alternation + multiple .* -> HIGH wins
  const highOverMed = auditReDoS('.*(a|ab)+.*');
  assert.equal(highOverMed.severity, 'HIGH');
  assert.equal(highOverMed.vulnerabilityScore, 80);
});

test('auditReDoS classifies safe linear patterns and returns fresh objects', () => {
  const safePatterns = [
    '',
    '^[a-z0-9_-]+$',
    '\\d{4}-\\d{2}-\\d{2}',
    'foo.*bar',
    '(alpha|beta)',
    'v(\\d+)\\.(\\d+)\\.(\\d+)',
  ];

  for (const pattern of safePatterns) {
    const report = auditReDoS(pattern);
    assert.deepEqual(report, {
      severity: 'SAFE',
      name: 'Linear Matching Verification',
      description: 'No catastrophic backtracking vectors detected. Deterministic execution guaranteed.',
      complexityOrder: 'O(N)',
      vulnerabilityScore: 5,
      remediation: 'None required.',
      isVulnerable: false,
    });
  }

  const first = auditReDoS('^[a-z]+$');
  first.severity = 'MUTATED';
  first.isVulnerable = true;
  const second = auditReDoS('^[a-z]+$');
  assert.equal(second.severity, 'SAFE');
  assert.equal(second.isVulnerable, false);
});
