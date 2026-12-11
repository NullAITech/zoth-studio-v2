import test from 'node:test';
import assert from 'node:assert/strict';

import * as sovereignBridgeDeepLink from '../src/utils/sovereignBridgeDeepLink.js';
import {
  SOVEREIGN_BRIDGE_DEEP_LINK_VERSION,
  SOVEREIGN_BRIDGE_CHANNELS,
  SOVEREIGN_BRIDGE_DEFAULT_CHANNEL,
  parseSovereignBridgeDeepLink,
  buildSovereignBridgeDeepLink,
} from '../src/utils/sovereignBridgeDeepLink.js';

const DEMO_ORIGIN = 'https://example.test';
const DEMO_ROUTE = '/tools/sovereign-agent-bridge';

test('exported surface and frozen constants match contract', () => {
  assert.deepEqual(Object.keys(sovereignBridgeDeepLink).sort(), [
    'SOVEREIGN_BRIDGE_CHANNELS',
    'SOVEREIGN_BRIDGE_DEEP_LINK_VERSION',
    'SOVEREIGN_BRIDGE_DEFAULT_CHANNEL',
    'buildSovereignBridgeDeepLink',
    'parseSovereignBridgeDeepLink',
  ]);

  assert.equal(SOVEREIGN_BRIDGE_DEEP_LINK_VERSION, '0.1.1');

  assert.deepEqual(
    [...SOVEREIGN_BRIDGE_CHANNELS],
    ['signal', 'simplex', 'matrix', 'telegram', 'webhook'],
  );
  assert.equal(SOVEREIGN_BRIDGE_CHANNELS.length, 5);
  assert.equal(new Set(SOVEREIGN_BRIDGE_CHANNELS).size, SOVEREIGN_BRIDGE_CHANNELS.length);
  assert.equal(Object.isFrozen(SOVEREIGN_BRIDGE_CHANNELS), true);
  assert.throws(() => {
    SOVEREIGN_BRIDGE_CHANNELS.push('irc');
  }, TypeError);
  assert.throws(() => {
    SOVEREIGN_BRIDGE_CHANNELS[0] = 'mutated';
  }, TypeError);

  assert.equal(SOVEREIGN_BRIDGE_DEFAULT_CHANNEL, 'signal');
  assert.equal(SOVEREIGN_BRIDGE_CHANNELS.includes(SOVEREIGN_BRIDGE_DEFAULT_CHANNEL), true);
  assert.equal(SOVEREIGN_BRIDGE_CHANNELS[0], SOVEREIGN_BRIDGE_DEFAULT_CHANNEL);
});

test('parseSovereignBridgeDeepLink returns safe defaults for empty, nullish, invalid, and throwing inputs', () => {
  const expectedDefault = { channel: SOVEREIGN_BRIDGE_DEFAULT_CHANNEL };

  for (const input of [
    '',
    '?',
    null,
    undefined,
    0,
    false,
    Number.NaN,
    {},
    '?channel=',
    '?channel=unknown',
    '?channel=discord',
    '?channel=%20matrix',
    '?channel=matrix%20',
    '?channel=webhook%0A',
    '?channel=%09simplex',
    '?CHANNEL=matrix',
    '?channel=__proto__',
    '?channel=constructor',
    '?channel=toString',
    '?channel=valueOf',
    Object.create(null),
    Symbol('search'),
    {
      toString() {
        throw new Error('forced conversion failure');
      },
    },
  ]) {
    assert.deepEqual(parseSovereignBridgeDeepLink(input), expectedDefault);
  }

  // Returns a fresh object per call so caller mutations cannot leak state.
  const first = parseSovereignBridgeDeepLink('');
  first.channel = 'mutated';
  assert.deepEqual(parseSovereignBridgeDeepLink(''), expectedDefault);
});

test('parseSovereignBridgeDeepLink validates all channels case-insensitively', () => {
  for (const channel of SOVEREIGN_BRIDGE_CHANNELS) {
    assert.deepEqual(parseSovereignBridgeDeepLink(`?channel=${channel}`), { channel });
    assert.deepEqual(parseSovereignBridgeDeepLink(`?channel=${channel.toUpperCase()}`), { channel });
  }

  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=SiMpLeX'), { channel: 'simplex' });
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=MaTrIx'), { channel: 'matrix' });
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=TeLeGrAm'), { channel: 'telegram' });
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=WeBhOoK'), { channel: 'webhook' });
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=SiGnAl'), { channel: 'signal' });
});

test('parseSovereignBridgeDeepLink handles query edge cases cleanly', () => {
  // Leading "?" is optional for URLSearchParams.
  assert.deepEqual(parseSovereignBridgeDeepLink('channel=simplex'), { channel: 'simplex' });

  // Unrelated parameters are ignored; duplicate keys use first occurrence.
  const syntheticRef = ['demo', 'ref', '01'].join('_');
  const parsedWithExtras = parseSovereignBridgeDeepLink(
    `?view=compact&channel=matrix&channel=telegram&ref=${syntheticRef}`,
  );
  assert.deepEqual(parsedWithExtras, { channel: 'matrix' });
  assert.deepEqual(Object.keys(parsedWithExtras), ['channel']);

  // Invalid first occurrence does not fall through to a later valid duplicate.
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=invalid&channel=webhook'), {
    channel: SOVEREIGN_BRIDGE_DEFAULT_CHANNEL,
  });

  // Percent-encoded valid values decode properly before allowlist lookup.
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=%6datrix'), { channel: 'matrix' });
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=%77ebhook'), { channel: 'webhook' });

  // Raw hash fragment attached to channel value invalidates it and falls back to default.
  assert.deepEqual(parseSovereignBridgeDeepLink('?channel=telegram#panel'), {
    channel: SOVEREIGN_BRIDGE_DEFAULT_CHANNEL,
  });

  // Custom stringifiable input object works when toString() succeeds.
  assert.deepEqual(
    parseSovereignBridgeDeepLink({ toString: () => '?channel=webhook' }),
    { channel: 'webhook' },
  );
});

test('buildSovereignBridgeDeepLink omits defaults and invalid options, emits canonical query params', () => {
  const base = `${DEMO_ORIGIN}${DEMO_ROUTE}`;

  // Omitted, empty, default, or invalid options produce bare base URL.
  assert.equal(buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE), base);
  assert.equal(buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, undefined), base);
  assert.equal(buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {}), base);
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      channel: SOVEREIGN_BRIDGE_DEFAULT_CHANNEL,
    }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      channel: SOVEREIGN_BRIDGE_DEFAULT_CHANNEL.toUpperCase(),
    }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 'unknown' }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: ' matrix ' }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: '__proto__' }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 'constructor' }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: null }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: undefined }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 42 }),
    base,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: false }),
    base,
  );

  // Non-default channels are normalized to lowercase; extra keys are ignored.
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 'SIMPLEX' }),
    `${base}?channel=simplex`,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 'Matrix', theme: 'dark' }),
    `${base}?channel=matrix`,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 'TeLeGrAm' }),
    `${base}?channel=telegram`,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: 'WEBHOOK' }),
    `${base}?channel=webhook`,
  );

  // Stringifiable channel values are coerced and normalized.
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      channel: { toString: () => 'SiMpLeX' },
    }),
    `${base}?channel=simplex`,
  );

  // Nullish and empty origin/pathname coerce cleanly to empty strings.
  assert.equal(buildSovereignBridgeDeepLink(null, undefined), '');
  assert.equal(buildSovereignBridgeDeepLink('', '', { channel: 'matrix' }), '?channel=matrix');
  assert.equal(
    buildSovereignBridgeDeepLink('', '/tmp/demo/bridge', { channel: 'webhook' }),
    '/tmp/demo/bridge?channel=webhook',
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, null, { channel: 'telegram' }),
    `${DEMO_ORIGIN}?channel=telegram`,
  );
  assert.equal(
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, '/home/demo/bridge', { channel: 'signal' }),
    `${DEMO_ORIGIN}/home/demo/bridge`,
  );

  // Passing null for opts fails on property access with TypeError.
  assert.throws(() => {
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, null);
  }, TypeError);

  // Unstringifiable option values throw TypeError.
  assert.throws(() => {
    buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { channel: Object.create(null) });
  }, TypeError);
});

test('buildSovereignBridgeDeepLink and parseSovereignBridgeDeepLink round-trip deterministically across all channels', () => {
  for (const channel of SOVEREIGN_BRIDGE_CHANNELS) {
    const opts = Object.freeze({ channel });
    const firstUrl = buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, opts);
    const secondUrl = buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, opts);
    assert.equal(firstUrl, secondUrl);

    const parsedUrl = new URL(firstUrl);
    assert.equal(parsedUrl.origin, DEMO_ORIGIN);
    assert.equal(parsedUrl.pathname, DEMO_ROUTE);

    if (channel === SOVEREIGN_BRIDGE_DEFAULT_CHANNEL) {
      assert.equal(parsedUrl.searchParams.has('channel'), false);
      assert.equal(parsedUrl.search, '');
    } else {
      assert.equal(parsedUrl.searchParams.get('channel'), channel);
      assert.equal(parsedUrl.search, `?channel=${channel}`);
    }

    const roundTripped = parseSovereignBridgeDeepLink(parsedUrl.search);
    assert.deepEqual(roundTripped, { channel });
    assert.equal(buildSovereignBridgeDeepLink(DEMO_ORIGIN, DEMO_ROUTE, roundTripped), firstUrl);
  }
});
