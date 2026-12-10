import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as omniPostDeepLink from '../src/utils/omniPostDeepLink.js';
import {
  OMNIPOST_DEEP_LINK_VERSION,
  OMNIPOST_PLATFORMS,
  parseOmniPostDeepLink,
  buildOmniPostDeepLink,
} from '../src/utils/omniPostDeepLink.js';

const DEMO_ORIGIN = 'https://studio.example.test';
const DEMO_PATH = '/tools/omnipost-social-engine';

describe('omniPostDeepLink exports and constants', () => {
  it('exposes the expected public API surface without unintended exports', () => {
    assert.deepEqual(
      Object.keys(omniPostDeepLink).sort(),
      [
        'OMNIPOST_DEEP_LINK_VERSION',
        'OMNIPOST_PLATFORMS',
        'buildOmniPostDeepLink',
        'parseOmniPostDeepLink',
      ],
    );
    assert.equal(typeof parseOmniPostDeepLink, 'function');
    assert.equal(typeof buildOmniPostDeepLink, 'function');
  });

  it('exports a valid semver version string', () => {
    assert.equal(typeof OMNIPOST_DEEP_LINK_VERSION, 'string');
    assert.equal(OMNIPOST_DEEP_LINK_VERSION, '2.5.1');
    assert.match(OMNIPOST_DEEP_LINK_VERSION, /^\d+\.\d+\.\d+$/);
  });

  it('exports an immutable allowlist of supported platforms', () => {
    assert.ok(Array.isArray(OMNIPOST_PLATFORMS));
    assert.ok(Object.isFrozen(OMNIPOST_PLATFORMS));
    assert.deepEqual([...OMNIPOST_PLATFORMS], ['x', 'linkedin', 'bluesky', 'json']);
    assert.throws(() => {
      OMNIPOST_PLATFORMS.push('other');
    }, TypeError);
    assert.throws(() => {
      OMNIPOST_PLATFORMS[0] = 'mutated';
    }, TypeError);
  });
});

describe('parseOmniPostDeepLink', () => {
  it('parses every allowlisted platform with and without leading question mark', () => {
    for (const platform of OMNIPOST_PLATFORMS) {
      assert.deepEqual(parseOmniPostDeepLink(`?platform=${platform}`), { platform });
      assert.deepEqual(parseOmniPostDeepLink(`platform=${platform}`), { platform });
    }
  });

  it('extracts platform alongside unrelated query parameters', () => {
    assert.deepEqual(
      parseOmniPostDeepLink('?view=preview&platform=linkedin&draft=2'),
      { platform: 'linkedin' },
    );
    assert.deepEqual(
      parseOmniPostDeepLink('tab=composer&platform=json&mode=compact'),
      { platform: 'json' },
    );
  });

  it('honors URLSearchParams first-value semantics on duplicate platform params', () => {
    assert.deepEqual(
      parseOmniPostDeepLink('?platform=bluesky&platform=json'),
      { platform: 'bluesky' },
    );
    assert.deepEqual(
      parseOmniPostDeepLink('?platform=unknown&platform=bluesky'),
      { platform: 'x' },
    );
  });

  it('decodes percent-encoded valid platform names', () => {
    assert.deepEqual(parseOmniPostDeepLink('?platform=blue%73ky'), { platform: 'bluesky' });
    assert.deepEqual(parseOmniPostDeepLink('?platform=%6a%73%6f%6e'), { platform: 'json' });
  });

  it('enforces exact lowercase matching without trimming whitespace', () => {
    const strictRejects = [
      '?platform=X',
      '?platform=LinkedIn',
      '?platform=LINKEDIN',
      '?platform=Bluesky',
      '?platform=JSON',
      '?platform=%20bluesky',
      '?platform=bluesky%20',
      '?platform=linkedin+',
      '?platform=+json',
    ];
    for (const search of strictRejects) {
      assert.deepEqual(parseOmniPostDeepLink(search), { platform: 'x' }, `expected default for ${search}`);
    }
  });

  it('falls back to default x for unknown, empty, or unsafe platform values', () => {
    const syntheticValue = ['demo', 'platform', '99'].join('_');
    const invalidSearches = [
      '',
      '?',
      '   ',
      '?other=linkedin',
      '?platform=',
      '?platform=xx',
      '?platform=mastodon',
      '?platform=threads',
      `?platform=${syntheticValue}`,
      '?platform=__proto__',
      '?platform=constructor',
      '?platform=prototype',
      '?platform=toString',
      '?platform=valueOf',
      '?platform=..%2Ftmp%2Fdemo',
      '?platform=scheme%3Anone',
    ];
    for (const search of invalidSearches) {
      const parsed = parseOmniPostDeepLink(search);
      assert.deepEqual(parsed, { platform: 'x' }, `expected default for ${search}`);
      assert.deepEqual(Object.keys(parsed), ['platform']);
    }
  });

  it('handles missing, nullish, primitive, and non-string inputs safely', () => {
    assert.deepEqual(parseOmniPostDeepLink(), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(undefined), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(null), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(false), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(0), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(42), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(Number.NaN), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink({}), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink([]), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(Symbol('demo')), { platform: 'x' });
  });

  it('accepts URLSearchParams and stringifiable objects', () => {
    const params = new URLSearchParams({ platform: 'json', ref: 'nav' });
    assert.deepEqual(parseOmniPostDeepLink(params), { platform: 'json' });

    const custom = { toString: () => '?platform=linkedin' };
    assert.deepEqual(parseOmniPostDeepLink(custom), { platform: 'linkedin' });
  });

  it('catches string-coercion failures and falls back cleanly to default x', () => {
    const throwingInput = {
      toString() {
        throw new Error('cannot coerce');
      },
    };
    const nullProtoObj = Object.create(null);

    assert.deepEqual(parseOmniPostDeepLink(throwingInput), { platform: 'x' });
    assert.deepEqual(parseOmniPostDeepLink(nullProtoObj), { platform: 'x' });
  });

  it('returns a fresh object on every call with no shared mutable state', () => {
    const first = parseOmniPostDeepLink('?platform=bluesky');
    first.platform = 'mutated';
    first.extra = true;

    const second = parseOmniPostDeepLink('?platform=bluesky');
    assert.deepEqual(second, { platform: 'bluesky' });
    assert.notEqual(first, second);
  });
});

describe('buildOmniPostDeepLink', () => {
  it('omits query string for default platform x and when opts is omitted or empty', () => {
    assert.equal(buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH), `${DEMO_ORIGIN}${DEMO_PATH}`);
    assert.equal(buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, undefined), `${DEMO_ORIGIN}${DEMO_PATH}`);
    assert.equal(buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, {}), `${DEMO_ORIGIN}${DEMO_PATH}`);
    assert.equal(
      buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, { platform: 'x' }),
      `${DEMO_ORIGIN}${DEMO_PATH}`,
    );
  });

  it('emits platform query parameter for each non-default allowlisted platform', () => {
    for (const platform of OMNIPOST_PLATFORMS.filter((p) => p !== 'x')) {
      assert.equal(
        buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, { platform }),
        `${DEMO_ORIGIN}${DEMO_PATH}?platform=${platform}`,
      );
    }
  });

  it('drops invalid, wrong-case, whitespace-padded, or prototype-key platform values', () => {
    const invalidPlatforms = [
      '',
      null,
      undefined,
      false,
      0,
      123,
      'xx',
      'X',
      'LinkedIn',
      'BLUESKY',
      'JSON',
      ' linkedin',
      'json ',
      'mastodon',
      '__proto__',
      'constructor',
      'toString',
      ['demo', 'tok', '01'].join('_'),
    ];
    for (const platform of invalidPlatforms) {
      assert.equal(
        buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, { platform }),
        `${DEMO_ORIGIN}${DEMO_PATH}`,
        `expected no query string for platform=${String(platform)}`,
      );
    }
  });

  it('ignores unrecognized option keys and does not mutate the caller opts object', () => {
    const opts = Object.freeze({ platform: 'bluesky', mode: 'preview', page: 2 });
    assert.equal(
      buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, opts),
      `${DEMO_ORIGIN}${DEMO_PATH}?platform=bluesky`,
    );

    const onlyUnknown = Object.freeze({ mode: 'preview', draft: 'a' });
    assert.equal(
      buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, onlyUnknown),
      `${DEMO_ORIGIN}${DEMO_PATH}`,
    );
  });

  it('coerces stringifiable platform option objects via String()', () => {
    const platformObj = { toString: () => 'linkedin' };
    assert.equal(
      buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, { platform: platformObj }),
      `${DEMO_ORIGIN}${DEMO_PATH}?platform=linkedin`,
    );
  });

  it('handles empty, nullish, or relative origin and pathname arguments cleanly', () => {
    assert.equal(buildOmniPostDeepLink('', DEMO_PATH, { platform: 'json' }), `${DEMO_PATH}?platform=json`);
    assert.equal(buildOmniPostDeepLink(DEMO_ORIGIN, '', { platform: 'linkedin' }), `${DEMO_ORIGIN}?platform=linkedin`);
    assert.equal(buildOmniPostDeepLink('', '', { platform: 'bluesky' }), '?platform=bluesky');
    assert.equal(buildOmniPostDeepLink('', '', { platform: 'x' }), '');
    assert.equal(buildOmniPostDeepLink(null, undefined, { platform: 'json' }), '?platform=json');
    assert.equal(buildOmniPostDeepLink(null, undefined, { platform: 'x' }), '');
    assert.equal(buildOmniPostDeepLink(), '');
  });

  it('throws TypeError when opts is explicitly null', () => {
    assert.throws(() => {
      buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, null);
    }, TypeError);
  });
});

describe('buildOmniPostDeepLink and parseOmniPostDeepLink round-trip invariants', () => {
  it('round-trips every allowlisted platform deterministically through URL search', () => {
    for (const platform of OMNIPOST_PLATFORMS) {
      const built = buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, { platform });
      const url = new URL(built);
      assert.equal(url.origin, DEMO_ORIGIN);
      assert.equal(url.pathname, DEMO_PATH);

      if (platform === 'x') {
        assert.equal(url.search, '');
      } else {
        assert.equal(url.search, `?platform=${platform}`);
      }

      const parsed = parseOmniPostDeepLink(url.search);
      assert.deepEqual(parsed, { platform });

      const rebuilt = buildOmniPostDeepLink(url.origin, url.pathname, parsed);
      assert.equal(rebuilt, built);
    }
  });

  it('normalizes invalid platforms to canonical default link on round-trip', () => {
    const built = buildOmniPostDeepLink(DEMO_ORIGIN, DEMO_PATH, { platform: 'unsupported' });
    const url = new URL(built);
    assert.equal(url.search, '');
    assert.deepEqual(parseOmniPostDeepLink(url.search), { platform: 'x' });
    assert.equal(
      buildOmniPostDeepLink(url.origin, url.pathname, parseOmniPostDeepLink(url.search)),
      `${DEMO_ORIGIN}${DEMO_PATH}`,
    );
  });
});
