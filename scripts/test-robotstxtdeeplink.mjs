import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROBOTS_TXT_DEEP_LINK_VERSION,
  ROBOTS_TXT_PRESETS,
  ROBOTS_TXT_DEFAULT_PRESET,
  ROBOTS_TXT_DEFAULT_PATH,
  ROBOTS_TXT_MAX_PATH,
  sanitizeRobotsPath,
  parseRobotsTxtDeepLink,
  buildRobotsTxtDeepLink,
} from '../src/utils/robotsTxtDeepLink.js';

const DEMO_ORIGIN = 'https://example.test';
const DEMO_ROUTE = '/tools/robots-txt-auditor';

test('exported constants match contract and presets array is frozen', () => {
  assert.equal(ROBOTS_TXT_DEEP_LINK_VERSION, '1.0.1');
  assert.deepEqual([...ROBOTS_TXT_PRESETS], ['ai-welcome', 'balanced', 'saas', 'strict']);
  assert.equal(Object.isFrozen(ROBOTS_TXT_PRESETS), true);
  assert.throws(() => {
    ROBOTS_TXT_PRESETS.push('custom');
  }, TypeError);
  assert.equal(ROBOTS_TXT_DEFAULT_PRESET, 'ai-welcome');
  assert.equal(ROBOTS_TXT_PRESETS.includes(ROBOTS_TXT_DEFAULT_PRESET), true);
  assert.equal(ROBOTS_TXT_DEFAULT_PATH, '/');
  assert.equal(ROBOTS_TXT_MAX_PATH, 200);
});

test('sanitizeRobotsPath accepts valid root-relative paths and rejects invalid ones', () => {
  assert.equal(sanitizeRobotsPath('/'), '/');
  assert.equal(sanitizeRobotsPath('/docs/guide'), '/docs/guide');
  assert.equal(sanitizeRobotsPath('/home/demo/robots'), '/home/demo/robots');
  assert.equal(sanitizeRobotsPath('/tmp/demo/path?k=v#top'), '/tmp/demo/path?k=v#top');
  assert.equal(sanitizeRobotsPath('/café/naïve/%20space'), '/café/naïve/%20space');

  assert.equal(sanitizeRobotsPath(null), '');
  assert.equal(sanitizeRobotsPath(undefined), '');
  assert.equal(sanitizeRobotsPath(''), '');
  assert.equal(sanitizeRobotsPath('docs/guide'), '');
  assert.equal(sanitizeRobotsPath(' /leading-space'), '');
  assert.equal(sanitizeRobotsPath('https://example.test/docs'), '');
  assert.equal(sanitizeRobotsPath(42), '');
  assert.equal(sanitizeRobotsPath(true), '');
  assert.equal(sanitizeRobotsPath({}), '');
  assert.equal(sanitizeRobotsPath({ toString: () => '/from-object' }), '/from-object');
});

test('sanitizeRobotsPath strips ASCII control characters before prefix check and length cap', () => {
  assert.equal(sanitizeRobotsPath('\u0000\u0007\n\r\t/admin\u001f/logs\u007f'), '/admin/logs');
  assert.equal(sanitizeRobotsPath('\u0000\u0001\u001f\u007f'), '');
  assert.equal(sanitizeRobotsPath('\n\rrelative/path'), '');

  const exact200 = `/${'a'.repeat(ROBOTS_TXT_MAX_PATH - 1)}`;
  assert.equal(sanitizeRobotsPath(exact200).length, ROBOTS_TXT_MAX_PATH);
  assert.equal(sanitizeRobotsPath(exact200), exact200);

  const over200 = `/${'b'.repeat(ROBOTS_TXT_MAX_PATH + 45)}`;
  const truncated = sanitizeRobotsPath(over200);
  assert.equal(truncated.length, ROBOTS_TXT_MAX_PATH);
  assert.equal(truncated, `/${'b'.repeat(ROBOTS_TXT_MAX_PATH - 1)}`);

  const withLeadingControls = `\u0000\u000a\u000d\u001f\u007f${exact200}`;
  assert.equal(sanitizeRobotsPath(withLeadingControls), exact200);
});

test('parseRobotsTxtDeepLink returns safe defaults on empty, invalid, or throwing inputs', () => {
  const expectedDefault = { preset: ROBOTS_TXT_DEFAULT_PRESET, path: null };

  assert.deepEqual(parseRobotsTxtDeepLink(''), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink('?'), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink(null), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink(undefined), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink(0), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink(false), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink('?preset=unknown&path=relative'), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink('?preset=%20strict&path='), expectedDefault);
  assert.deepEqual(parseRobotsTxtDeepLink('?path=%00%0A%7F'), expectedDefault);

  // Non-convertible objects trigger the catch fallback cleanly.
  assert.deepEqual(parseRobotsTxtDeepLink(Object.create(null)), expectedDefault);
  assert.deepEqual(
    parseRobotsTxtDeepLink({
      toString() {
        throw new Error('forced conversion failure');
      },
    }),
    expectedDefault,
  );
});

test('parseRobotsTxtDeepLink validates presets case-insensitively and sanitizes paths', () => {
  for (const preset of ROBOTS_TXT_PRESETS) {
    assert.deepEqual(parseRobotsTxtDeepLink(`?preset=${preset}`), { preset, path: null });
    assert.deepEqual(parseRobotsTxtDeepLink(`?preset=${preset.toUpperCase()}`), {
      preset,
      path: null,
    });
  }

  assert.deepEqual(parseRobotsTxtDeepLink('?preset=SaAs&path=/api/v2/items'), {
    preset: 'saas',
    path: '/api/v2/items',
  });

  // Leading "?" is optional for URLSearchParams.
  assert.deepEqual(parseRobotsTxtDeepLink('preset=balanced&path=%2Fdocs%2Fintro'), {
    preset: 'balanced',
    path: '/docs/intro',
  });

  // Explicit root path "/" is preserved by parse (distinct from omitted path -> null).
  assert.deepEqual(parseRobotsTxtDeepLink('?path=/'), {
    preset: ROBOTS_TXT_DEFAULT_PRESET,
    path: '/',
  });

  // Control characters are stripped and paths > 200 chars are truncated.
  assert.deepEqual(parseRobotsTxtDeepLink('?preset=strict&path=%00%0A/tmp/demo%0D/file%7F'), {
    preset: 'strict',
    path: '/tmp/demo/file',
  });

  const longPath = `/${'x'.repeat(240)}`;
  const parsedLong = parseRobotsTxtDeepLink(`?path=${encodeURIComponent(longPath)}`);
  assert.equal(parsedLong.path.length, ROBOTS_TXT_MAX_PATH);
  assert.equal(parsedLong.path, longPath.slice(0, ROBOTS_TXT_MAX_PATH));

  // Unrelated params are ignored; duplicate params use first occurrence per URLSearchParams.get().
  assert.deepEqual(
    parseRobotsTxtDeepLink('?extra=1&preset=strict&preset=saas&path=/first&path=/second'),
    { preset: 'strict', path: '/first' },
  );

  // Encoded query strings inside path survive decoding intact.
  const nestedPath = '/search?q=robots&page=2';
  assert.deepEqual(
    parseRobotsTxtDeepLink(`?preset=balanced&path=${encodeURIComponent(nestedPath)}`),
    { preset: 'balanced', path: nestedPath },
  );
});

test('buildRobotsTxtDeepLink omits defaults and invalid options, emits canonical query params', () => {
  const base = `${DEMO_ORIGIN}${DEMO_ROUTE}`;

  assert.equal(buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE), base);
  assert.equal(buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {}), base);
  assert.equal(
    buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { preset: 'ai-welcome', path: '/' }),
    base,
  );
  assert.equal(
    buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { preset: 'AI-WELCOME', path: '\n/\r' }),
    base,
  );
  assert.equal(
    buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { preset: 'nonexistent', path: 'relative' }),
    base,
  );

  assert.equal(
    buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { preset: 'STRICT' }),
    `${base}?preset=strict`,
  );
  assert.equal(
    buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { path: '/admin/audit' }),
    `${base}?path=%2Fadmin%2Faudit`,
  );
  assert.equal(
    buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { preset: 'SaAs', path: '/home/demo/app' }),
    `${base}?preset=saas&path=%2Fhome%2Fdemo%2Fapp`,
  );

  // Control characters stripped and path truncated in emitted URL.
  const longWithCtrl = `\u0000/${'z'.repeat(230)}\u007f`;
  const builtLong = buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
    preset: 'balanced',
    path: longWithCtrl,
  });
  const parsedUrl = new URL(builtLong);
  assert.equal(parsedUrl.searchParams.get('preset'), 'balanced');
  assert.equal(parsedUrl.searchParams.get('path'), `/${'z'.repeat(ROBOTS_TXT_MAX_PATH - 1)}`);

  // Nullish origin/pathname coerce cleanly to empty strings.
  assert.equal(buildRobotsTxtDeepLink(null, undefined), '');
  assert.equal(buildRobotsTxtDeepLink('', '', { preset: 'strict' }), '?preset=strict');
  assert.equal(buildRobotsTxtDeepLink('', '/tools', { path: '/docs' }), '/tools?path=%2Fdocs');
});

test('buildRobotsTxtDeepLink and parseRobotsTxtDeepLink round-trip deterministically without mutating opts', () => {
  const samplePaths = [
    '/',
    '/docs',
    '/home/demo/section?sort=asc&limit=10',
    `/${'k'.repeat(ROBOTS_TXT_MAX_PATH - 1)}`,
  ];

  for (const preset of ROBOTS_TXT_PRESETS) {
    for (const path of samplePaths) {
      const opts = Object.freeze({ preset, path });
      const firstUrl = buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, opts);
      const secondUrl = buildRobotsTxtDeepLink(DEMO_ORIGIN, DEMO_ROUTE, opts);
      assert.equal(firstUrl, secondUrl);

      const urlObj = new URL(firstUrl);
      const parsed = parseRobotsTxtDeepLink(urlObj.search);
      assert.equal(parsed.preset, preset);
      assert.equal(parsed.path, path === ROBOTS_TXT_DEFAULT_PATH ? null : path);
    }
  }
});
