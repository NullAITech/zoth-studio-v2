import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as pwaManifestAudit from '../src/utils/pwaManifestAudit.js';
import {
  PWA_MANIFEST_AUDIT_VERSION,
  PWA_MANIFEST_AUDIT_CHECK_COUNT,
  PWA_MANIFEST_DISPLAY_MODES,
  auditPwaManifest,
} from '../src/utils/pwaManifestAudit.js';

function createValidManifest(overrides = {}) {
  return {
    name: 'Demo Studio App',
    short_name: 'DemoApp',
    start_url: '/app/index.html',
    scope: '/app/',
    display: 'standalone',
    theme_color: '#111827',
    background_color: '#0b0f19',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: './icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
    ],
    ...overrides,
  };
}

function createValidServiceWorker() {
  return [
    "const OFFLINE_FALLBACK = '/offline.html';",
    "self.addEventListener('fetch', (event) => {",
    "  if (event.request.mode === 'navigate') {",
    '    event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_FALLBACK)));',
    '  }',
    '});',
  ].join('\n');
}

function findCheck(result, title) {
  const match = result.checks.find((check) => check.title === title);
  assert.ok(match, `Expected check "${title}" to be present`);
  return match;
}

describe('pwaManifestAudit module exports', () => {
  it('exposes the expected public API surface and constants', () => {
    assert.deepEqual(Object.keys(pwaManifestAudit).sort(), [
      'PWA_MANIFEST_AUDIT_CHECK_COUNT',
      'PWA_MANIFEST_AUDIT_VERSION',
      'PWA_MANIFEST_DISPLAY_MODES',
      'auditPwaManifest',
    ]);
    assert.equal(PWA_MANIFEST_AUDIT_VERSION, '2.6.0');
    assert.equal(PWA_MANIFEST_AUDIT_CHECK_COUNT, 11);
    assert.equal(typeof auditPwaManifest, 'function');
  });

  it('freezes PWA_MANIFEST_DISPLAY_MODES with the three installable display modes', () => {
    assert.equal(Object.isFrozen(PWA_MANIFEST_DISPLAY_MODES), true);
    assert.deepEqual(PWA_MANIFEST_DISPLAY_MODES, [
      'standalone',
      'fullscreen',
      'minimal-ui',
    ]);
    assert.throws(() => {
      PWA_MANIFEST_DISPLAY_MODES.push('browser');
    }, TypeError);
  });
});

describe('auditPwaManifest — happy paths and determinism', () => {
  it('passes all 10 manifest checks when swCode is omitted', () => {
    const result = auditPwaManifest(createValidManifest());

    assert.equal(result.version, PWA_MANIFEST_AUDIT_VERSION);
    assert.equal(result.total, 10);
    assert.equal(result.passed, 10);
    assert.equal(result.score, 100);
    assert.equal(result.installable, true);
    assert.equal(result.checks.length, 10);
    assert.equal(result.checks.every((c) => c.pass === true), true);
  });

  it('passes all 11 checks (matching PWA_MANIFEST_AUDIT_CHECK_COUNT) when valid swCode is provided', () => {
    const result = auditPwaManifest(createValidManifest(), createValidServiceWorker());

    assert.equal(result.version, PWA_MANIFEST_AUDIT_VERSION);
    assert.equal(result.total, PWA_MANIFEST_AUDIT_CHECK_COUNT);
    assert.equal(result.passed, PWA_MANIFEST_AUDIT_CHECK_COUNT);
    assert.equal(result.score, 100);
    assert.equal(result.installable, true);
    assert.equal(
      findCheck(result, 'ServiceWorker registers offline navigation fallback').pass,
      true
    );
  });

  it('accepts all three allowed display modes and all three root-relative icon prefixes', () => {
    for (const display of PWA_MANIFEST_DISPLAY_MODES) {
      const manifest = createValidManifest({
        display,
        icons: [
          { src: '/assets/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: './assets/icon-512.webp', sizes: '512x512', type: 'image/webp', purpose: 'maskable' },
          { src: '../shared/badge.svg', sizes: '256x256', type: 'image/svg+xml' },
        ],
      });
      const result = auditPwaManifest(manifest);
      assert.equal(result.installable, true, `Expected display="${display}" to be installable`);
      assert.equal(findCheck(result, 'Display mode standalone, fullscreen or minimal-ui').pass, true);
      assert.equal(findCheck(result, 'All icon srcs root-relative').pass, true);
      assert.equal(findCheck(result, 'Icon media types are image/*').pass, true);
    }
  });

  it('is deterministic and does not mutate the input manifest', () => {
    const manifest = createValidManifest();
    const snapshot = structuredClone(manifest);
    const sw = createValidServiceWorker();

    const first = auditPwaManifest(manifest, sw);
    const second = auditPwaManifest(manifest, sw);

    assert.deepEqual(first, second);
    assert.notEqual(first.checks, second.checks);
    assert.deepEqual(manifest, snapshot);
  });
});

describe('auditPwaManifest — individual manifest checks', () => {
  it('validates manifest name with whitespace trimming', () => {
    const missing = auditPwaManifest(createValidManifest({ name: '' }));
    const whitespace = auditPwaManifest(createValidManifest({ name: '   \t\n  ' }));

    assert.equal(findCheck(missing, 'Web App Manifest provided & named').pass, false);
    assert.equal(missing.installable, false);
    assert.equal(findCheck(whitespace, 'Web App Manifest provided & named').pass, false);
    assert.equal(whitespace.passed, 9);
    assert.equal(whitespace.score, 90);
  });

  it('validates start_url, scope presence, and scope prefix coverage of start_url', () => {
    const missingStart = auditPwaManifest(createValidManifest({ start_url: '', scope: '/' }));
    assert.equal(findCheck(missingStart, 'Valid start_url and scope defined').pass, false);
    assert.equal(findCheck(missingStart, 'Scope covers start_url').pass, false);

    const missingScope = auditPwaManifest(createValidManifest({ start_url: '/app/', scope: '' }));
    assert.equal(findCheck(missingScope, 'Valid start_url and scope defined').pass, false);
    assert.equal(findCheck(missingScope, 'Scope covers start_url').pass, false);

    const outOfScope = auditPwaManifest(
      createValidManifest({ scope: '/app/', start_url: '/other/index.html' })
    );
    assert.equal(findCheck(outOfScope, 'Valid start_url and scope defined').pass, true);
    assert.equal(findCheck(outOfScope, 'Scope covers start_url').pass, false);
    assert.equal(outOfScope.passed, 9);

    const exactMatch = auditPwaManifest(createValidManifest({ scope: '/', start_url: '/?source=pwa' }));
    assert.equal(findCheck(exactMatch, 'Scope covers start_url').pass, true);
  });

  it('rejects unsupported or wrongly cased display modes', () => {
    for (const badDisplay of ['browser', 'window-controls-overlay', 'STANDALONE', '', undefined]) {
      const result = auditPwaManifest(createValidManifest({ display: badDisplay }));
      assert.equal(
        findCheck(result, 'Display mode standalone, fullscreen or minimal-ui').pass,
        false,
        `Expected display="${String(badDisplay)}" to fail`
      );
      assert.equal(result.installable, false);
    }
  });

  it('checks 192x192 and 512x512 icon sizes strictly', () => {
    const only192 = auditPwaManifest(
      createValidManifest({
        icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' }],
      })
    );
    assert.equal(findCheck(only192, '192x192 root-relative icon declared').pass, true);
    assert.equal(findCheck(only192, '512x512 root-relative icon declared').pass, false);

    const only512 = auditPwaManifest(
      createValidManifest({
        icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
      })
    );
    assert.equal(findCheck(only512, '192x192 root-relative icon declared').pass, false);
    assert.equal(findCheck(only512, '512x512 root-relative icon declared').pass, true);

    const combinedAndUpper = auditPwaManifest(
      createValidManifest({
        icons: [
          { src: '/icon-multi.png', sizes: '192x192 512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icon-upper.png', sizes: '192X192', type: 'image/png' },
        ],
      })
    );
    assert.equal(findCheck(combinedAndUpper, '192x192 root-relative icon declared').pass, false);
    assert.equal(findCheck(combinedAndUpper, '512x512 root-relative icon declared').pass, false);
  });

  it('rejects empty icons and non-root-relative icon srcs', () => {
    const noIcons = auditPwaManifest(createValidManifest({ icons: [] }));
    assert.equal(findCheck(noIcons, 'All icon srcs root-relative').pass, false);
    assert.equal(findCheck(noIcons, 'Icon media types are image/*').pass, true);

    const badSrcs = [
      'https://cdn.example.invalid/icon-192.png',
      'icons/icon-192.png',
      'data:image/png;base64,AA==',
      '',
      123,
    ];
    for (const src of badSrcs) {
      const result = auditPwaManifest(
        createValidManifest({
          icons: [
            { src, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        })
      );
      assert.equal(
        findCheck(result, 'All icon srcs root-relative').pass,
        false,
        `Expected src="${String(src)}" to fail root-relative check`
      );
    }
  });

  it('validates icon media types (allows omitted type, rejects non-image/* types)', () => {
    const omittedType = auditPwaManifest(
      createValidManifest({
        icons: [
          { src: '/icon-192.png', sizes: '192x192', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: '', purpose: 'maskable' },
        ],
      })
    );
    assert.equal(findCheck(omittedType, 'Icon media types are image/*').pass, true);
    assert.equal(omittedType.installable, true);

    for (const badType of ['application/octet-stream', 'text/plain', 'IMAGE/png']) {
      const result = auditPwaManifest(
        createValidManifest({
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: badType, purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        })
      );
      assert.equal(
        findCheck(result, 'Icon media types are image/*').pass,
        false,
        `Expected type="${badType}" to fail`
      );
    }
  });

  it('validates maskable purpose substring matching', () => {
    const noMaskable = auditPwaManifest(
      createValidManifest({
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'monochrome' },
        ],
      })
    );
    assert.equal(findCheck(noMaskable, 'Advanced maskable icon purpose declared').pass, false);

    const standaloneMaskable = auditPwaManifest(
      createValidManifest({
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      })
    );
    assert.equal(
      findCheck(standaloneMaskable, 'Advanced maskable icon purpose declared').pass,
      true
    );
  });

  it('requires both theme_color and background_color', () => {
    const noTheme = auditPwaManifest(createValidManifest({ theme_color: '' }));
    const noBg = auditPwaManifest(createValidManifest({ background_color: undefined }));

    assert.equal(findCheck(noTheme, 'Theme color & background color set').pass, false);
    assert.equal(findCheck(noBg, 'Theme color & background color set').pass, false);
  });
});

describe('auditPwaManifest — ServiceWorker offline fallback check', () => {
  it('omits the ServiceWorker check when swCode is empty or non-string', () => {
    for (const swCode of [undefined, null, '', 0, 123, true, {}, []]) {
      const result = auditPwaManifest(createValidManifest(), swCode);
      assert.equal(result.total, 10, `Expected 10 checks for swCode=${String(swCode)}`);
      assert.equal(
        result.checks.some((c) => c.title === 'ServiceWorker registers offline navigation fallback'),
        false
      );
    }
  });

  it('fails when swCode contains the OFfline typo even if all valid snippets are present', () => {
    const swWithTypo = `${createValidServiceWorker()}\n// OFfline fallback typo`;
    const result = auditPwaManifest(createValidManifest(), swWithTypo);

    assert.equal(result.total, 11);
    assert.equal(result.passed, 10);
    assert.equal(result.score, 91);
    assert.equal(result.installable, false);
    assert.equal(
      findCheck(result, 'ServiceWorker registers offline navigation fallback').pass,
      false
    );
  });

  it('fails when any required ServiceWorker offline fallback token is missing', () => {
    const cases = [
      {
        label: 'whitespace-only swCode',
        sw: '   ',
      },
      {
        label: 'missing OFFLINE_FALLBACK identifier',
        sw: "if (event.request.mode === 'navigate') { caches.match('/offline.html'); }",
      },
      {
        label: 'missing navigate mode check (uses double quotes)',
        sw: 'const OFFLINE_FALLBACK = "/offline.html"; if (event.request.mode === "navigate") { caches.match(OFFLINE_FALLBACK); }',
      },
      {
        label: 'missing caches.match(OFFLINE_FALLBACK)',
        sw: "const OFFLINE_FALLBACK = '/offline.html'; if (event.request.mode === 'navigate') { fetch(OFFLINE_FALLBACK); }",
      },
    ];

    for (const { label, sw } of cases) {
      const result = auditPwaManifest(createValidManifest(), sw);
      assert.equal(result.total, 11, label);
      assert.equal(
        findCheck(result, 'ServiceWorker registers offline navigation fallback').pass,
        false,
        label
      );
      assert.equal(result.installable, false, label);
    }
  });
});

describe('auditPwaManifest — malformed inputs and score edge cases', () => {
  it('handles null, undefined, and primitive manifest inputs safely', () => {
    for (const badManifest of [undefined, null, 'not-an-object', 42, false]) {
      const result = auditPwaManifest(badManifest);
      assert.equal(result.version, PWA_MANIFEST_AUDIT_VERSION);
      assert.equal(result.total, 10);
      assert.equal(result.passed, 1); // vacuous truth on empty icons array for image/* check
      assert.equal(result.score, 10);
      assert.equal(result.installable, false);
    }
  });

  it('handles non-array icons gracefully', () => {
    const result = auditPwaManifest(createValidManifest({ icons: { src: '/icon-192.png' } }));
    assert.equal(findCheck(result, '192x192 root-relative icon declared').pass, false);
    assert.equal(findCheck(result, '512x512 root-relative icon declared').pass, false);
    assert.equal(findCheck(result, 'All icon srcs root-relative').pass, false);
    assert.equal(findCheck(result, 'Advanced maskable icon purpose declared').pass, false);
    assert.equal(findCheck(result, 'Icon media types are image/*').pass, true);
    assert.equal(result.passed, 6);
    assert.equal(result.score, 60);
  });

  it('computes 0% score when all checks fail (with and without swCode)', () => {
    const failingManifest = {
      name: '   ',
      start_url: '',
      scope: '',
      display: 'browser',
      icons: [{ src: 'relative.png', sizes: '64x64', type: 'text/plain', purpose: 'any' }],
      theme_color: '',
      background_color: '',
    };

    const withoutSw = auditPwaManifest(failingManifest);
    assert.equal(withoutSw.passed, 0);
    assert.equal(withoutSw.total, 10);
    assert.equal(withoutSw.score, 0);
    assert.equal(withoutSw.installable, false);

    const withSw = auditPwaManifest(failingManifest, '// no offline fallback');
    assert.equal(withSw.passed, 0);
    assert.equal(withSw.total, 11);
    assert.equal(withSw.score, 0);
    assert.equal(withSw.installable, false);
  });
});
