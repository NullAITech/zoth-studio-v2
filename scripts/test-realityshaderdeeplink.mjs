import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REALITY_SHADER_DEEP_LINK_VERSION,
  REALITY_SHADER_REALITIES,
  REALITY_SHADER_TABS,
  REALITY_SHADER_DEFAULT_REALITY,
  REALITY_SHADER_DEFAULT_TAB,
  parseRealityShaderDeepLink,
  buildRealityShaderDeepLink,
} from '../src/utils/realityShaderDeepLink.js';

const DEMO_ORIGIN = 'https://example.test';
const DEMO_PATH = '/tools/reality-shader-forge';

test('exported constants match specification and are frozen', () => {
  assert.equal(REALITY_SHADER_DEEP_LINK_VERSION, '3.4.1');
  assert.deepEqual(
    [...REALITY_SHADER_REALITIES],
    ['gold', 'matrix', 'ghost', 'cyan', 'incognito'],
  );
  assert.deepEqual(
    [...REALITY_SHADER_TABS],
    ['colors', 'toml', 'css', 'frag'],
  );
  assert.equal(Object.isFrozen(REALITY_SHADER_REALITIES), true);
  assert.equal(Object.isFrozen(REALITY_SHADER_TABS), true);
  assert.equal(REALITY_SHADER_DEFAULT_REALITY, 'gold');
  assert.equal(REALITY_SHADER_DEFAULT_TAB, 0);
  assert.ok(REALITY_SHADER_REALITIES.includes(REALITY_SHADER_DEFAULT_REALITY));
  assert.equal(REALITY_SHADER_TABS[REALITY_SHADER_DEFAULT_TAB], 'colors');
});

test('parseRealityShaderDeepLink falls back to defaults on empty or missing input', () => {
  const expected = {
    reality: REALITY_SHADER_DEFAULT_REALITY,
    tab: REALITY_SHADER_DEFAULT_TAB,
  };
  for (const input of [undefined, null, '', '?', 0, false]) {
    assert.deepEqual(parseRealityShaderDeepLink(input), expected);
  }
});

test('parseRealityShaderDeepLink parses all valid realities and tabs (with or without leading ?)', () => {
  for (const reality of REALITY_SHADER_REALITIES) {
    for (let tabIndex = 0; tabIndex < REALITY_SHADER_TABS.length; tabIndex += 1) {
      const tabName = REALITY_SHADER_TABS[tabIndex];
      assert.deepEqual(
        parseRealityShaderDeepLink(`?reality=${reality}&tab=${tabName}`),
        { reality, tab: tabIndex },
      );
      assert.deepEqual(
        parseRealityShaderDeepLink(`reality=${reality}&tab=${tabName}`),
        { reality, tab: tabIndex },
      );
    }
  }
});

test('parseRealityShaderDeepLink normalizes case and ignores unrelated parameters', () => {
  assert.deepEqual(
    parseRealityShaderDeepLink('?reality=MaTrIx&tab=FRAG'),
    { reality: 'matrix', tab: 3 },
  );
  assert.deepEqual(
    parseRealityShaderDeepLink('?utm=demo&reality=INCOGNITO&mode=preview&tab=TOML'),
    { reality: 'incognito', tab: 1 },
  );
});

test('parseRealityShaderDeepLink validates reality and tab independently and rejects invalid values', () => {
  assert.deepEqual(
    parseRealityShaderDeepLink('?reality=ghost&tab=invalid'),
    { reality: 'ghost', tab: 0 },
  );
  assert.deepEqual(
    parseRealityShaderDeepLink('?reality=unknown&tab=css'),
    { reality: 'gold', tab: 2 },
  );
  // Numeric tab index is not a valid tab slug
  assert.deepEqual(
    parseRealityShaderDeepLink('?reality=cyan&tab=2'),
    { reality: 'cyan', tab: 0 },
  );
  // Whitespace-padded values do not match allowed enums
  assert.deepEqual(
    parseRealityShaderDeepLink('?reality=%20matrix%20&tab=%20css%20'),
    { reality: 'gold', tab: 0 },
  );
  // Duplicate params resolve to first occurrence per URLSearchParams.get
  assert.deepEqual(
    parseRealityShaderDeepLink('?reality=cyan&reality=ghost&tab=toml&tab=frag'),
    { reality: 'cyan', tab: 1 },
  );
});

test('parseRealityShaderDeepLink handles hostile coercions and returns fresh objects', () => {
  const throwingInput = {
    toString() {
      throw new TypeError('cannot stringify');
    },
  };
  assert.deepEqual(
    parseRealityShaderDeepLink(throwingInput),
    { reality: REALITY_SHADER_DEFAULT_REALITY, tab: REALITY_SHADER_DEFAULT_TAB },
  );

  const first = parseRealityShaderDeepLink('?reality=matrix&tab=toml');
  first.reality = 'mutated';
  first.tab = 99;
  const second = parseRealityShaderDeepLink('?reality=matrix&tab=toml');
  assert.deepEqual(second, { reality: 'matrix', tab: 1 });
});

test('buildRealityShaderDeepLink omits default and invalid options', () => {
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, {}),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'gold', tab: 0 }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'GOLD', tab: 0 }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'invalid', tab: -1 }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'invalid', tab: 4 }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: null, tab: 1.5 }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: '', tab: Number.NaN }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: undefined, tab: 'css' }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: undefined, tab: Infinity }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
});

test('buildRealityShaderDeepLink emits normalized non-default params and handles partial origin/path', () => {
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'MATRIX' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?reality=matrix`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { tab: 2 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?tab=css`,
  );
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'Ghost', tab: 3 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?reality=ghost&tab=frag`,
  );
  // Numeric string tab coerces cleanly via Number()
  assert.equal(
    buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality: 'cyan', tab: '1' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?reality=cyan&tab=toml`,
  );
  // Empty or nullish origin/pathname fall back to empty strings
  assert.equal(
    buildRealityShaderDeepLink('', DEMO_PATH, { reality: 'incognito', tab: 1 }),
    `${DEMO_PATH}?reality=incognito&tab=toml`,
  );
  assert.equal(
    buildRealityShaderDeepLink(null, undefined, { reality: 'ghost', tab: 2 }),
    '?reality=ghost&tab=css',
  );
  assert.equal(buildRealityShaderDeepLink(null, undefined), '');
});

test('buildRealityShaderDeepLink and parseRealityShaderDeepLink round-trip every valid combination', () => {
  for (const reality of REALITY_SHADER_REALITIES) {
    for (let tab = 0; tab < REALITY_SHADER_TABS.length; tab += 1) {
      const link = buildRealityShaderDeepLink(DEMO_ORIGIN, DEMO_PATH, { reality, tab });
      const parsedUrl = new URL(link);
      assert.equal(parsedUrl.origin, DEMO_ORIGIN);
      assert.equal(parsedUrl.pathname, DEMO_PATH);
      assert.equal(
        parsedUrl.searchParams.has('reality'),
        reality !== REALITY_SHADER_DEFAULT_REALITY,
      );
      assert.equal(
        parsedUrl.searchParams.has('tab'),
        tab !== REALITY_SHADER_DEFAULT_TAB,
      );
      assert.deepEqual(
        parseRealityShaderDeepLink(parsedUrl.search),
        { reality, tab },
      );
    }
  }
});
