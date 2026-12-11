import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRODUCT_HUNT_DEEP_LINK_VERSION,
  PRODUCT_HUNT_CHECKS,
  PRODUCT_HUNT_DEFAULT_CHECKS,
  parseProductHuntDeepLink,
  buildProductHuntDeepLink,
} from '../src/utils/productHuntDeepLink.js';

const DEMO_ORIGIN = 'https://studio.example';
const DEMO_PATH = '/tools/producthunt-connector';

test('exported constants have expected values, membership, and immutability', () => {
  assert.equal(PRODUCT_HUNT_DEEP_LINK_VERSION, '1.1.1');
  assert.match(PRODUCT_HUNT_DEEP_LINK_VERSION, /^\d+\.\d+\.\d+$/);

  assert.deepEqual(
    [...PRODUCT_HUNT_CHECKS],
    [
      'gallery-1270x760',
      'thumb-240x240',
      'demo-video',
      'maker-comment',
      'schedule-pt',
      'makers-linked',
    ],
  );
  assert.equal(Object.isFrozen(PRODUCT_HUNT_CHECKS), true);
  assert.equal(new Set(PRODUCT_HUNT_CHECKS).size, PRODUCT_HUNT_CHECKS.length);
  assert.throws(() => {
    PRODUCT_HUNT_CHECKS.push('extra-check');
  }, TypeError);

  assert.deepEqual(
    [...PRODUCT_HUNT_DEFAULT_CHECKS],
    [
      'gallery-1270x760',
      'thumb-240x240',
      'maker-comment',
      'makers-linked',
    ],
  );
  assert.equal(Object.isFrozen(PRODUCT_HUNT_DEFAULT_CHECKS), true);
  assert.equal(new Set(PRODUCT_HUNT_DEFAULT_CHECKS).size, PRODUCT_HUNT_DEFAULT_CHECKS.length);
  assert.throws(() => {
    PRODUCT_HUNT_DEFAULT_CHECKS.pop();
  }, TypeError);

  for (const id of PRODUCT_HUNT_DEFAULT_CHECKS) {
    assert.ok(
      PRODUCT_HUNT_CHECKS.includes(id),
      `default check "${id}" must be included in PRODUCT_HUNT_CHECKS`,
    );
  }
});

test('parseProductHuntDeepLink returns fresh default checks when checks param is absent', () => {
  const expected = [...PRODUCT_HUNT_DEFAULT_CHECKS];

  for (const input of ['', '?', undefined, null, 0, false, '?tab=launch', 'view=summary&sort=asc']) {
    const parsed = parseProductHuntDeepLink(input);
    assert.deepEqual(parsed, { checks: expected });
  }

  const first = parseProductHuntDeepLink('');
  first.checks.push('demo-video');
  const second = parseProductHuntDeepLink('');
  assert.deepEqual(second.checks, expected);
  assert.deepEqual([...PRODUCT_HUNT_DEFAULT_CHECKS], expected);
});

test('parseProductHuntDeepLink parses valid subsets with or without leading question mark', () => {
  assert.deepEqual(
    parseProductHuntDeepLink('?checks=gallery-1270x760,demo-video'),
    { checks: ['gallery-1270x760', 'demo-video'] },
  );
  assert.deepEqual(
    parseProductHuntDeepLink('checks=schedule-pt,thumb-240x240'),
    { checks: ['schedule-pt', 'thumb-240x240'] },
  );
  assert.deepEqual(
    parseProductHuntDeepLink('?checks=makers-linked%2Cdemo-video%2Cschedule-pt'),
    { checks: ['makers-linked', 'demo-video', 'schedule-pt'] },
  );
  assert.deepEqual(
    parseProductHuntDeepLink(`?checks=${PRODUCT_HUNT_CHECKS.join(',')}`),
    { checks: [...PRODUCT_HUNT_CHECKS] },
  );
});

test('parseProductHuntDeepLink deduplicates, filters invalid/case-mismatched/prototype IDs, and preserves order', () => {
  assert.deepEqual(
    parseProductHuntDeepLink('?checks=schedule-pt,demo-video,schedule-pt,demo-video'),
    { checks: ['schedule-pt', 'demo-video'] },
  );

  assert.deepEqual(
    parseProductHuntDeepLink('?checks=unknown,,DEMO-VIDEO, demo-video ,maker-comment,__proto__,constructor,toString,thumb-240x240'),
    { checks: ['maker-comment', 'thumb-240x240'] },
  );

  assert.deepEqual(parseProductHuntDeepLink('?checks='), { checks: [] });
  assert.deepEqual(parseProductHuntDeepLink('?checks=,,,'), { checks: [] });
  assert.deepEqual(parseProductHuntDeepLink('?checks=invalid-a,invalid-b'), { checks: [] });
});

test('parseProductHuntDeepLink handles multiple params, repeated checks keys, and throwing inputs safely', () => {
  assert.deepEqual(
    parseProductHuntDeepLink('?mode=preview&checks=demo-video,schedule-pt&ref=panel'),
    { checks: ['demo-video', 'schedule-pt'] },
  );

  // URLSearchParams.get() reads the first matching key
  assert.deepEqual(
    parseProductHuntDeepLink('?checks=demo-video&checks=schedule-pt'),
    { checks: ['demo-video'] },
  );

  // Inputs whose string coercion throws must be caught and return defaults
  const throwingInput = {
    toString() {
      throw new Error('cannot coerce');
    },
  };
  assert.deepEqual(
    parseProductHuntDeepLink(throwingInput),
    { checks: [...PRODUCT_HUNT_DEFAULT_CHECKS] },
  );
  assert.deepEqual(
    parseProductHuntDeepLink(Object.create(null)),
    { checks: [...PRODUCT_HUNT_DEFAULT_CHECKS] },
  );
});

test('buildProductHuntDeepLink omits query string for default checks regardless of order, duplicates, or noise', () => {
  const baseUrl = `${DEMO_ORIGIN}${DEMO_PATH}`;

  assert.equal(buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH), baseUrl);
  assert.equal(buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, {}), baseUrl);
  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks: [...PRODUCT_HUNT_DEFAULT_CHECKS] }),
    baseUrl,
  );
  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks: [...PRODUCT_HUNT_DEFAULT_CHECKS].reverse() }),
    baseUrl,
  );
  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      checks: [
        'makers-linked',
        'unknown-id',
        'gallery-1270x760',
        'makers-linked',
        'thumb-240x240',
        null,
        'maker-comment',
      ],
    }),
    baseUrl,
  );
});

test('buildProductHuntDeepLink omits query string for empty, invalid, or non-array checks', () => {
  const baseUrl = `${DEMO_ORIGIN}${DEMO_PATH}`;

  for (const checks of [[], ['invalid'], [null, undefined, '', 123], 'demo-video', null, undefined, 42, { a: 1 }]) {
    assert.equal(buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks }), baseUrl);
  }
});

test('buildProductHuntDeepLink serializes non-default valid checks in deduplicated first-seen order', () => {
  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      checks: ['gallery-1270x760', 'demo-video'],
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}?checks=gallery-1270x760%2Cdemo-video`,
  );

  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      checks: ['schedule-pt', 'bad-id', 'demo-video', 'schedule-pt', '', 'maker-comment'],
      ignoredOption: 'noop',
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}?checks=schedule-pt%2Cdemo-video%2Cmaker-comment`,
  );

  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      checks: [...PRODUCT_HUNT_CHECKS],
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}?checks=${encodeURIComponent(PRODUCT_HUNT_CHECKS.join(','))}`,
  );
});

test('buildProductHuntDeepLink handles missing or empty origin/pathname and coercible check values', () => {
  assert.equal(
    buildProductHuntDeepLink('', DEMO_PATH, { checks: ['demo-video'] }),
    `${DEMO_PATH}?checks=demo-video`,
  );
  assert.equal(
    buildProductHuntDeepLink(null, undefined, { checks: ['schedule-pt'] }),
    '?checks=schedule-pt',
  );
  assert.equal(
    buildProductHuntDeepLink(undefined, undefined, {}),
    '',
  );

  const coercibleCheck = { toString: () => 'demo-video' };
  assert.equal(
    buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks: [coercibleCheck] }),
    `${DEMO_ORIGIN}${DEMO_PATH}?checks=demo-video`,
  );
});

test('buildProductHuntDeepLink and parseProductHuntDeepLink round-trip deterministically', () => {
  const cases = [
    ...PRODUCT_HUNT_CHECKS.map((id) => [id]),
    ['gallery-1270x760', 'demo-video'],
    ['schedule-pt', 'makers-linked', 'thumb-240x240'],
    [...PRODUCT_HUNT_CHECKS],
    [...PRODUCT_HUNT_CHECKS].reverse(),
    [...PRODUCT_HUNT_DEFAULT_CHECKS],
  ];

  for (const checks of cases) {
    const urlA = buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks });
    const urlB = buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks });
    assert.equal(urlA, urlB);

    const parsed = parseProductHuntDeepLink(new URL(urlA).search);
    assert.deepEqual(parsed.checks, checks);
  }

  // Explicitly document the empty-array asymmetry: build omits ?checks=, so parsing returns defaults
  const emptyBuilt = buildProductHuntDeepLink(DEMO_ORIGIN, DEMO_PATH, { checks: [] });
  assert.equal(emptyBuilt, `${DEMO_ORIGIN}${DEMO_PATH}`);
  assert.deepEqual(parseProductHuntDeepLink(new URL(emptyBuilt).search).checks, [...PRODUCT_HUNT_DEFAULT_CHECKS]);
});
