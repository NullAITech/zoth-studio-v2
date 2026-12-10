import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  POD_ROUTER_DEEP_LINK_VERSION,
  POD_SCENARIOS,
  POD_OBJECTIVES,
  parsePodRouterDeepLink,
  buildPodRouterDeepLink,
} from '../src/utils/podRouterDeepLink.js';

const BASE_ORIGIN = 'https://example.test';
const BASE_PATH = '/tools/pod-router';

describe('podRouterDeepLink exports and constants', () => {
  it('exports the expected version string and functions', () => {
    assert.equal(typeof POD_ROUTER_DEEP_LINK_VERSION, 'string');
    assert.equal(POD_ROUTER_DEEP_LINK_VERSION, '2.5.1');
    assert.equal(typeof parsePodRouterDeepLink, 'function');
    assert.equal(typeof buildPodRouterDeepLink, 'function');
  });

  it('exports frozen POD_SCENARIOS and POD_OBJECTIVES allowlists', () => {
    assert.deepEqual(POD_SCENARIOS, [
      'us-apparel',
      'eu-framed-art',
      'au-poster-pack',
      'uk-hoodie-balanced',
    ]);
    assert.deepEqual(POD_OBJECTIVES, [
      'lowest-cost',
      'fastest',
      'zero-tariff',
    ]);
    assert.equal(Object.isFrozen(POD_SCENARIOS), true);
    assert.equal(Object.isFrozen(POD_OBJECTIVES), true);
    assert.throws(() => {
      POD_SCENARIOS.push('extra-scenario');
    }, TypeError);
    assert.throws(() => {
      POD_OBJECTIVES.push('extra-objective');
    }, TypeError);
  });
});

describe('parsePodRouterDeepLink', () => {
  it('returns default preset and null objective for empty or missing inputs', () => {
    const emptyInputs = [undefined, null, '', '?', 0, false, NaN];
    for (const input of emptyInputs) {
      assert.deepEqual(parsePodRouterDeepLink(input), {
        preset: 'us-apparel',
        objective: null,
      });
    }
  });

  it('parses every valid scenario preset with or without leading question mark', () => {
    for (const preset of POD_SCENARIOS) {
      assert.deepEqual(parsePodRouterDeepLink(`?preset=${preset}`), {
        preset,
        objective: null,
      });
      assert.deepEqual(parsePodRouterDeepLink(`preset=${preset}`), {
        preset,
        objective: null,
      });
    }
  });

  it('parses every valid objective while defaulting preset to us-apparel', () => {
    for (const objective of POD_OBJECTIVES) {
      assert.deepEqual(parsePodRouterDeepLink(`?objective=${objective}`), {
        preset: 'us-apparel',
        objective,
      });
    }
  });

  it('parses all combinations of valid preset and objective regardless of parameter order', () => {
    for (const preset of POD_SCENARIOS) {
      for (const objective of POD_OBJECTIVES) {
        assert.deepEqual(
          parsePodRouterDeepLink(`?preset=${preset}&objective=${objective}`),
          { preset, objective },
        );
        assert.deepEqual(
          parsePodRouterDeepLink(`?objective=${objective}&preset=${preset}`),
          { preset, objective },
        );
      }
    }
  });

  it('ignores unrelated query parameters and decodes percent-encoded valid values', () => {
    assert.deepEqual(
      parsePodRouterDeepLink('?view=grid&preset=au-poster-pack&sort=asc&objective=zero-tariff'),
      { preset: 'au-poster-pack', objective: 'zero-tariff' },
    );
    assert.deepEqual(
      parsePodRouterDeepLink('?preset=eu%2Dframed%2Dart&objective=lowest%2Dcost'),
      { preset: 'eu-framed-art', objective: 'lowest-cost' },
    );
  });

  it('uses the first value when duplicate parameters appear', () => {
    assert.deepEqual(
      parsePodRouterDeepLink('?preset=eu-framed-art&preset=au-poster-pack&objective=fastest&objective=zero-tariff'),
      { preset: 'eu-framed-art', objective: 'fastest' },
    );
    assert.deepEqual(
      parsePodRouterDeepLink('?preset=unknown-one&preset=eu-framed-art'),
      { preset: 'us-apparel', objective: null },
    );
  });

  it('rejects unknown, uppercase, whitespace-padded, and partial invalid values', () => {
    const unknownVal = ['demo', 'unknown', '01'].join('-');
    assert.deepEqual(
      parsePodRouterDeepLink(`?preset=${unknownVal}&objective=${unknownVal}`),
      { preset: 'us-apparel', objective: null },
    );
    assert.deepEqual(
      parsePodRouterDeepLink('?preset=EU-FRAMED-ART&objective=FASTEST'),
      { preset: 'us-apparel', objective: null },
    );
    assert.deepEqual(
      parsePodRouterDeepLink('?preset=%20eu-framed-art%20&objective=%20fastest%20'),
      { preset: 'us-apparel', objective: null },
    );
    assert.deepEqual(
      parsePodRouterDeepLink(`?preset=uk-hoodie-balanced&objective=${unknownVal}`),
      { preset: 'uk-hoodie-balanced', objective: null },
    );
    assert.deepEqual(
      parsePodRouterDeepLink(`?preset=${unknownVal}&objective=lowest-cost`),
      { preset: 'us-apparel', objective: 'lowest-cost' },
    );
  });

  it('rejects Object.prototype property names and injection-like strings', () => {
    const protoNames = ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty'];
    for (const name of protoNames) {
      assert.deepEqual(
        parsePodRouterDeepLink(`?preset=${name}&objective=${name}`),
        { preset: 'us-apparel', objective: null },
      );
    }
    assert.deepEqual(
      parsePodRouterDeepLink('?preset=eu-framed-art%26objective%3Dfastest'),
      { preset: 'us-apparel', objective: null },
    );
  });

  it('handles non-string inputs, malformed encoding, and objects that throw on stringification', () => {
    assert.deepEqual(parsePodRouterDeepLink(12345), {
      preset: 'us-apparel',
      objective: null,
    });
    assert.deepEqual(parsePodRouterDeepLink({}), {
      preset: 'us-apparel',
      objective: null,
    });
    assert.deepEqual(parsePodRouterDeepLink('?preset=%E0%A4%A&objective=%'), {
      preset: 'us-apparel',
      objective: null,
    });
    assert.deepEqual(parsePodRouterDeepLink(Object.create(null)), {
      preset: 'us-apparel',
      objective: null,
    });
    assert.deepEqual(
      parsePodRouterDeepLink({
        toString() {
          throw new Error('stringify failed');
        },
      }),
      { preset: 'us-apparel', objective: null },
    );
    assert.deepEqual(
      parsePodRouterDeepLink({
        toString() {
          return '?preset=au-poster-pack&objective=fastest';
        },
      }),
      { preset: 'au-poster-pack', objective: 'fastest' },
    );
  });

  it('returns a fresh result object on each call', () => {
    const first = parsePodRouterDeepLink('');
    first.preset = 'mutated';
    first.objective = 'mutated';
    const second = parsePodRouterDeepLink('');
    assert.notEqual(first, second);
    assert.deepEqual(second, { preset: 'us-apparel', objective: null });
  });
});

describe('buildPodRouterDeepLink', () => {
  it('omits query string when opts are omitted, empty, or use only the default preset', () => {
    assert.equal(buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH), `${BASE_ORIGIN}${BASE_PATH}`);
    assert.equal(buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, {}), `${BASE_ORIGIN}${BASE_PATH}`);
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { preset: 'us-apparel' }),
      `${BASE_ORIGIN}${BASE_PATH}`,
    );
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { preset: 'us-apparel', objective: null }),
      `${BASE_ORIGIN}${BASE_PATH}`,
    );
  });

  it('omits us-apparel preset while preserving a valid objective', () => {
    for (const objective of POD_OBJECTIVES) {
      assert.equal(
        buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { preset: 'us-apparel', objective }),
        `${BASE_ORIGIN}${BASE_PATH}?objective=${objective}`,
      );
      assert.equal(
        buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { objective }),
        `${BASE_ORIGIN}${BASE_PATH}?objective=${objective}`,
      );
    }
  });

  it('serializes non-default presets alone and combined with valid objectives', () => {
    const nonDefaultPresets = POD_SCENARIOS.filter((p) => p !== 'us-apparel');
    for (const preset of nonDefaultPresets) {
      assert.equal(
        buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { preset }),
        `${BASE_ORIGIN}${BASE_PATH}?preset=${preset}`,
      );
      for (const objective of POD_OBJECTIVES) {
        assert.equal(
          buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { preset, objective }),
          `${BASE_ORIGIN}${BASE_PATH}?preset=${preset}&objective=${objective}`,
        );
      }
    }
  });

  it('drops invalid presets, invalid objectives, and unknown option keys', () => {
    const badVal = ['demo', 'bad', '02'].join('-');
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, {
        preset: badVal,
        objective: badVal,
        extra: 'ignored',
      }),
      `${BASE_ORIGIN}${BASE_PATH}`,
    );
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, {
        preset: 'EU-FRAMED-ART',
        objective: 'fastest',
      }),
      `${BASE_ORIGIN}${BASE_PATH}?objective=fastest`,
    );
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, {
        preset: 'eu-framed-art&objective=fastest',
        objective: 'toString',
      }),
      `${BASE_ORIGIN}${BASE_PATH}`,
    );
  });

  it('handles empty or omitted origin and pathname segments cleanly', () => {
    assert.equal(buildPodRouterDeepLink('', '', {}), '');
    assert.equal(buildPodRouterDeepLink(undefined, undefined), '');
    assert.equal(
      buildPodRouterDeepLink('', BASE_PATH, { preset: 'eu-framed-art' }),
      `${BASE_PATH}?preset=eu-framed-art`,
    );
    assert.equal(
      buildPodRouterDeepLink(null, BASE_PATH, { objective: 'zero-tariff' }),
      `${BASE_PATH}?objective=zero-tariff`,
    );
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, '', { objective: 'lowest-cost' }),
      `${BASE_ORIGIN}?objective=lowest-cost`,
    );
  });

  it('does not mutate frozen opts and throws TypeError if opts is explicitly null', () => {
    const frozenOpts = Object.freeze({ preset: 'uk-hoodie-balanced', objective: 'fastest' });
    assert.equal(
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, frozenOpts),
      `${BASE_ORIGIN}${BASE_PATH}?preset=uk-hoodie-balanced&objective=fastest`,
    );
    assert.throws(() => {
      buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, null);
    }, TypeError);
  });
});

describe('round-trip and canonicalization invariants', () => {
  it('preserves every valid (preset, objective) pair across build -> parse -> rebuild', () => {
    const objectiveChoices = [null, ...POD_OBJECTIVES];
    for (const preset of POD_SCENARIOS) {
      for (const objective of objectiveChoices) {
        const built = buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, { preset, objective });
        const url = new URL(built);
        assert.equal(url.origin, BASE_ORIGIN);
        assert.equal(url.pathname, BASE_PATH);

        const parsed = parsePodRouterDeepLink(url.search);
        assert.deepEqual(parsed, { preset, objective });

        const rebuilt = buildPodRouterDeepLink(BASE_ORIGIN, BASE_PATH, parsed);
        assert.equal(rebuilt, built);
      }
    }
  });
});
