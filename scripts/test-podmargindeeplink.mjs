import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  POD_DEEP_LINK_VERSION,
  POD_PRODUCT_PRESETS,
  parsePodMarginDeepLink,
  buildPodMarginDeepLink,
} from '../src/utils/podMarginDeepLink.js';

const DEMO_ORIGIN = 'https://studio.example.test';
const DEMO_PATH = '/tools/pod-margin-sentinel';
const DEFAULT_PRESET = 'cc-1717-tee';
const EXPECTED_PRESETS = [
  'cc-1717-tee',
  'japandi-poster-18x24',
  'heavy-hoodie-18500',
  'ceramic-mug-15oz',
];

describe('podMarginDeepLink constants', () => {
  it('exports the expected semantic version string', () => {
    assert.equal(typeof POD_DEEP_LINK_VERSION, 'string');
    assert.equal(POD_DEEP_LINK_VERSION, '2.5.1');
    assert.match(POD_DEEP_LINK_VERSION, /^\d+\.\d+\.\d+$/);
  });

  it('exports a frozen list of unique valid product presets', () => {
    assert.ok(Array.isArray(POD_PRODUCT_PRESETS));
    assert.ok(Object.isFrozen(POD_PRODUCT_PRESETS));
    assert.deepEqual([...POD_PRODUCT_PRESETS], EXPECTED_PRESETS);
    assert.equal(new Set(POD_PRODUCT_PRESETS).size, POD_PRODUCT_PRESETS.length);
    for (const preset of POD_PRODUCT_PRESETS) {
      assert.equal(typeof preset, 'string');
      assert.ok(preset.length > 0);
    }
  });

  it('rejects mutation attempts on POD_PRODUCT_PRESETS in strict mode', () => {
    assert.throws(() => {
      POD_PRODUCT_PRESETS.push('extra-preset');
    }, TypeError);
    assert.throws(() => {
      POD_PRODUCT_PRESETS[0] = 'mutated-preset';
    }, TypeError);
    assert.deepEqual([...POD_PRODUCT_PRESETS], EXPECTED_PRESETS);
  });
});

describe('parsePodMarginDeepLink', () => {
  it('parses every valid preset with or without a leading question mark', () => {
    for (const preset of POD_PRODUCT_PRESETS) {
      assert.deepEqual(parsePodMarginDeepLink(`?preset=${preset}`), { preset });
      assert.deepEqual(parsePodMarginDeepLink(`preset=${preset}`), { preset });
    }
  });

  it('extracts a valid preset alongside unrelated query parameters', () => {
    assert.deepEqual(
      parsePodMarginDeepLink('?utm_source=demo&preset=heavy-hoodie-18500&tab=margin'),
      { preset: 'heavy-hoodie-18500' },
    );
    assert.deepEqual(
      parsePodMarginDeepLink('view=compact&preset=japandi-poster-18x24'),
      { preset: 'japandi-poster-18x24' },
    );
  });

  it('decodes percent-encoded preset values', () => {
    assert.deepEqual(
      parsePodMarginDeepLink('?preset=ceramic%2Dmug%2D15oz'),
      { preset: 'ceramic-mug-15oz' },
    );
  });

  it('uses the first preset parameter when duplicates are present', () => {
    assert.deepEqual(
      parsePodMarginDeepLink('?preset=ceramic-mug-15oz&preset=heavy-hoodie-18500'),
      { preset: 'ceramic-mug-15oz' },
    );
    assert.deepEqual(
      parsePodMarginDeepLink('?preset=unknown-slug&preset=ceramic-mug-15oz'),
      { preset: DEFAULT_PRESET },
    );
  });

  it('falls back to the default preset for empty, missing, or non-string inputs', () => {
    const fallbackInputs = [undefined, null, '', '?', '   ', 0, 42, false, true, {}];
    for (const input of fallbackInputs) {
      assert.deepEqual(parsePodMarginDeepLink(input), { preset: DEFAULT_PRESET });
    }
  });

  it('falls back safely when string coercion throws inside try/catch', () => {
    const throwingInput = {
      toString() {
        throw new Error('forced coercion failure');
      },
    };
    assert.deepEqual(parsePodMarginDeepLink(throwingInput), { preset: DEFAULT_PRESET });
    assert.deepEqual(parsePodMarginDeepLink(Symbol('uncoercible')), { preset: DEFAULT_PRESET });
  });

  it('falls back for unknown, empty, padded, case-mismatched, or prototype-named presets', () => {
    const syntheticUnknown = ['demo', 'preset', '99'].join('-');
    const invalidQueries = [
      `?preset=${syntheticUnknown}`,
      '?preset=',
      '?preset',
      '?PRESET=ceramic-mug-15oz',
      '?preset=CERAMIC-MUG-15OZ',
      '?preset=Japandi-Poster-18x24',
      '?preset=%20ceramic-mug-15oz%20',
      '?preset=toString',
      '?preset=constructor',
      '?preset=__proto__',
      '?other=ceramic-mug-15oz',
    ];
    for (const query of invalidQueries) {
      assert.deepEqual(parsePodMarginDeepLink(query), { preset: DEFAULT_PRESET });
    }
  });

  it('returns a fresh isolated object containing only the preset key', () => {
    const first = parsePodMarginDeepLink('?preset=heavy-hoodie-18500');
    const second = parsePodMarginDeepLink('?preset=heavy-hoodie-18500');
    assert.notEqual(first, second);
    assert.deepEqual(Object.keys(first), ['preset']);
    first.preset = 'tampered';
    assert.deepEqual(parsePodMarginDeepLink('?preset=heavy-hoodie-18500'), {
      preset: 'heavy-hoodie-18500',
    });
  });
});

describe('buildPodMarginDeepLink', () => {
  it('omits query parameters when opts is omitted, empty, or set to the default preset', () => {
    const expectedBase = `${DEMO_ORIGIN}${DEMO_PATH}`;
    assert.equal(buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH), expectedBase);
    assert.equal(buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, undefined), expectedBase);
    assert.equal(buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, {}), expectedBase);
    assert.equal(
      buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: DEFAULT_PRESET }),
      expectedBase,
    );
  });

  it('emits preset query parameter for every non-default valid preset', () => {
    for (const preset of POD_PRODUCT_PRESETS) {
      if (preset === DEFAULT_PRESET) continue;
      assert.equal(
        buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset }),
        `${DEMO_ORIGIN}${DEMO_PATH}?preset=${preset}`,
      );
    }
  });

  it('ignores invalid presets and unrecognized option keys', () => {
    const expectedBase = `${DEMO_ORIGIN}${DEMO_PATH}`;
    const syntheticUnknown = ['demo', 'unknown', '01'].join('-');
    const invalidPresets = [
      '',
      null,
      undefined,
      syntheticUnknown,
      'HEAVY-HOODIE-18500',
      ' ceramic-mug-15oz ',
      'constructor',
      123,
    ];
    for (const preset of invalidPresets) {
      assert.equal(buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset }), expectedBase);
    }
    assert.equal(
      buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, {
        preset: 'japandi-poster-18x24',
        extra: 'ignored',
        count: 5,
      }),
      `${DEMO_ORIGIN}${DEMO_PATH}?preset=japandi-poster-18x24`,
    );
  });

  it('handles empty or nullish origin and pathname values cleanly', () => {
    assert.equal(
      buildPodMarginDeepLink('', DEMO_PATH, { preset: 'ceramic-mug-15oz' }),
      `${DEMO_PATH}?preset=ceramic-mug-15oz`,
    );
    assert.equal(
      buildPodMarginDeepLink(DEMO_ORIGIN, '', { preset: 'ceramic-mug-15oz' }),
      `${DEMO_ORIGIN}?preset=ceramic-mug-15oz`,
    );
    assert.equal(
      buildPodMarginDeepLink(null, undefined, { preset: 'ceramic-mug-15oz' }),
      '?preset=ceramic-mug-15oz',
    );
    assert.equal(buildPodMarginDeepLink('', '', {}), '');
    assert.equal(buildPodMarginDeepLink(null, null), '');
  });

  it('does not mutate the caller opts object and rejects null opts', () => {
    const opts = Object.freeze({ preset: 'heavy-hoodie-18500', tag: 'v1' });
    const built = buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, opts);
    assert.equal(built, `${DEMO_ORIGIN}${DEMO_PATH}?preset=heavy-hoodie-18500`);
    assert.throws(() => {
      buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, null);
    }, TypeError);
  });
});

describe('round-trip determinism', () => {
  it('round-trips every preset deterministically through build and parse', () => {
    for (const preset of POD_PRODUCT_PRESETS) {
      const urlA = buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset });
      const urlB = buildPodMarginDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset });
      assert.equal(urlA, urlB);

      const parsedUrl = new URL(urlA);
      const parsedA = parsePodMarginDeepLink(parsedUrl.search);
      const parsedB = parsePodMarginDeepLink(parsedUrl.search);
      assert.deepEqual(parsedA, { preset });
      assert.deepEqual(parsedB, { preset });
    }
  });
});
