import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REGEX_DROID_DEEP_LINK_VERSION,
  REGEX_DROID_PRESETS,
  REGEX_DROID_TABS,
  REGEX_DROID_DEFAULT_PRESET,
  REGEX_DROID_DEFAULT_TAB,
  parseRegexDroidDeepLink,
  buildRegexDroidDeepLink,
} from '../src/utils/regexDroidDeepLink.js';

const DEMO_ORIGIN = 'https://example.test';
const DEMO_PATH = '/tools/regex-droid-builder';

test('exported constants match specification and are frozen', () => {
  assert.equal(REGEX_DROID_DEEP_LINK_VERSION, '1.0.1');
  assert.deepEqual(
    [...REGEX_DROID_PRESETS],
    [
      'email',
      'url',
      'ipv4',
      'uuid_v4',
      'jwt_token',
      'semver',
      'hex_color',
      'redos_vulnerable',
    ],
  );
  assert.deepEqual(
    [...REGEX_DROID_TABS],
    ['matcher', 'ast', 'export'],
  );
  assert.equal(Object.isFrozen(REGEX_DROID_PRESETS), true);
  assert.equal(Object.isFrozen(REGEX_DROID_TABS), true);
  assert.throws(() => {
    REGEX_DROID_PRESETS.push('extra');
  }, TypeError);
  assert.throws(() => {
    REGEX_DROID_TABS.push('extra');
  }, TypeError);
  assert.equal(REGEX_DROID_DEFAULT_PRESET, 'email');
  assert.equal(REGEX_DROID_DEFAULT_TAB, 0);
  assert.ok(REGEX_DROID_PRESETS.includes(REGEX_DROID_DEFAULT_PRESET));
  assert.equal(REGEX_DROID_TABS[REGEX_DROID_DEFAULT_TAB], 'matcher');
});

test('parseRegexDroidDeepLink falls back to defaults on empty or missing input', () => {
  const expected = {
    preset: REGEX_DROID_DEFAULT_PRESET,
    tab: REGEX_DROID_DEFAULT_TAB,
  };
  for (const input of [undefined, null, '', '?', '   ', 0, false]) {
    assert.deepEqual(parseRegexDroidDeepLink(input), expected);
  }
});

test('parseRegexDroidDeepLink parses all valid presets and tabs (with or without leading ?)', () => {
  for (const preset of REGEX_DROID_PRESETS) {
    for (let tabIndex = 0; tabIndex < REGEX_DROID_TABS.length; tabIndex += 1) {
      const tabName = REGEX_DROID_TABS[tabIndex];
      assert.deepEqual(
        parseRegexDroidDeepLink(`?preset=${preset}&tab=${tabName}`),
        { preset, tab: tabIndex },
      );
      assert.deepEqual(
        parseRegexDroidDeepLink(`preset=${preset}&tab=${tabName}`),
        { preset, tab: tabIndex },
      );
    }
  }
});

test('parseRegexDroidDeepLink normalizes case, decodes query encoding, and ignores unrelated parameters', () => {
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=UUID_V4&tab=AST'),
    { preset: 'uuid_v4', tab: 1 },
  );
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=ReDoS_Vulnerable&tab=ExPoRt'),
    { preset: 'redos_vulnerable', tab: 2 },
  );
  assert.deepEqual(
    parseRegexDroidDeepLink('?utm=demo&preset=HEX%5FCOLOR&mode=preview&tab=EXPORT'),
    { preset: 'hex_color', tab: 2 },
  );
});

test('parseRegexDroidDeepLink validates preset and tab independently and rejects invalid values', () => {
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=semver&tab=invalid'),
    { preset: 'semver', tab: 0 },
  );
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=unknown&tab=ast'),
    { preset: 'email', tab: 1 },
  );
  // Numeric tab index is not a valid tab slug
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=ipv4&tab=1'),
    { preset: 'ipv4', tab: 0 },
  );
  // Whitespace-padded values do not match allowed enums
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=%20semver%20&tab=%20export%20'),
    { preset: 'email', tab: 0 },
  );
  // Prototype property names are rejected
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=constructor&tab=toString'),
    { preset: 'email', tab: 0 },
  );
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=__proto__&tab=valueOf'),
    { preset: 'email', tab: 0 },
  );
  // Duplicate params resolve to first occurrence per URLSearchParams.get
  assert.deepEqual(
    parseRegexDroidDeepLink('?preset=url&preset=semver&tab=ast&tab=export'),
    { preset: 'url', tab: 1 },
  );
});

test('parseRegexDroidDeepLink handles hostile coercions and returns fresh objects', () => {
  const throwingInput = {
    toString() {
      throw new TypeError('cannot stringify');
    },
  };
  assert.deepEqual(
    parseRegexDroidDeepLink(throwingInput),
    { preset: REGEX_DROID_DEFAULT_PRESET, tab: REGEX_DROID_DEFAULT_TAB },
  );
  assert.deepEqual(
    parseRegexDroidDeepLink(Symbol('demo')),
    { preset: REGEX_DROID_DEFAULT_PRESET, tab: REGEX_DROID_DEFAULT_TAB },
  );

  const first = parseRegexDroidDeepLink('?preset=semver&tab=ast');
  first.preset = 'mutated';
  first.tab = 99;
  const second = parseRegexDroidDeepLink('?preset=semver&tab=ast');
  assert.deepEqual(second, { preset: 'semver', tab: 1 });
});

test('buildRegexDroidDeepLink omits default and invalid options', () => {
  const base = `${DEMO_ORIGIN}${DEMO_PATH}`;
  assert.equal(buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH), base);
  assert.equal(buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, {}), base);
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'email', tab: 0 }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'EMAIL', tab: 0 }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'invalid', tab: -1 }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'constructor', tab: 3 }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: null, tab: 1.5 }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: '', tab: Number.NaN }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: undefined, tab: 'ast' }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: ' semver ', tab: Infinity }),
    base,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: undefined, tab: -Infinity }),
    base,
  );
});

test('buildRegexDroidDeepLink emits normalized non-default params and handles partial origin/path', () => {
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'SEMVER' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=semver`,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { tab: 2 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?tab=export`,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'email', tab: 1 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?tab=ast`,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'url', tab: 0 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=url`,
  );
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'ReDoS_Vulnerable', tab: 2 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=redos_vulnerable&tab=export`,
  );
  // Numeric string tab coerces cleanly via Number()
  assert.equal(
    buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'ipv4', tab: '1' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=ipv4&tab=ast`,
  );
  // Empty or nullish origin/pathname fall back to empty strings
  assert.equal(
    buildRegexDroidDeepLink('', DEMO_PATH, { preset: 'uuid_v4', tab: 1 }),
    `${DEMO_PATH}?preset=uuid_v4&tab=ast`,
  );
  assert.equal(
    buildRegexDroidDeepLink(null, undefined, { preset: 'hex_color', tab: 2 }),
    '?preset=hex_color&tab=export',
  );
  assert.equal(buildRegexDroidDeepLink(null, undefined), '');
});

test('buildRegexDroidDeepLink and parseRegexDroidDeepLink round-trip every valid combination deterministically', () => {
  for (const preset of REGEX_DROID_PRESETS) {
    for (let tab = 0; tab < REGEX_DROID_TABS.length; tab += 1) {
      const link = buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset, tab });
      const repeated = buildRegexDroidDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset, tab });
      assert.equal(link, repeated);

      const parsedUrl = new URL(link);
      assert.equal(parsedUrl.origin, DEMO_ORIGIN);
      assert.equal(parsedUrl.pathname, DEMO_PATH);
      assert.equal(
        parsedUrl.searchParams.has('preset'),
        preset !== REGEX_DROID_DEFAULT_PRESET,
      );
      assert.equal(
        parsedUrl.searchParams.has('tab'),
        tab !== REGEX_DROID_DEFAULT_TAB,
      );
      assert.deepEqual(
        parseRegexDroidDeepLink(parsedUrl.search),
        { preset, tab },
      );
    }
  }
});
