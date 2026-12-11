import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PWA_MANIFEST_DEEP_LINK_VERSION,
  PWA_MANIFEST_PRESETS,
  PWA_MANIFEST_DEFAULT_PRESET,
  parsePwaManifestDeepLink,
  buildPwaManifestDeepLink,
} from '../src/utils/pwaManifestDeepLink.js';

import * as serverMirror from '../server/pwa-manifest-deep-link.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const DEMO_ORIGIN = 'https://studio.example';
const DEMO_PATH = '/tools/pwa-manifest-builder';

const EXPECTED_PRESETS = [
  'ecommerce',
  'game',
  'productivity',
  'dashboard',
  'social',
  'media',
  'offline-doc',
  'fitness',
  'travel',
  'food',
  'portfolio',
  'minimal',
];

test('exported constants have expected values, uniqueness, and immutability', () => {
  assert.equal(PWA_MANIFEST_DEEP_LINK_VERSION, '2.5.1');
  assert.match(PWA_MANIFEST_DEEP_LINK_VERSION, /^\d+\.\d+\.\d+$/);

  assert.deepEqual([...PWA_MANIFEST_PRESETS], EXPECTED_PRESETS);
  assert.equal(PWA_MANIFEST_PRESETS.length, 12);
  assert.equal(new Set(PWA_MANIFEST_PRESETS).size, PWA_MANIFEST_PRESETS.length);
  assert.equal(Object.isFrozen(PWA_MANIFEST_PRESETS), true);

  for (const preset of PWA_MANIFEST_PRESETS) {
    assert.equal(typeof preset, 'string');
    assert.equal(preset, preset.toLowerCase());
    assert.match(preset, /^[a-z]+(?:-[a-z]+)*$/);
  }

  assert.throws(() => {
    PWA_MANIFEST_PRESETS.push('extra');
  }, TypeError);

  assert.throws(() => {
    PWA_MANIFEST_PRESETS[0] = 'mutated';
  }, TypeError);

  assert.equal(PWA_MANIFEST_DEFAULT_PRESET, 'ecommerce');
  assert.equal(PWA_MANIFEST_PRESETS.includes(PWA_MANIFEST_DEFAULT_PRESET), true);
  assert.equal(PWA_MANIFEST_PRESETS[0], PWA_MANIFEST_DEFAULT_PRESET);
});

test('browser utility and loopback server mirror are byte-identical with matching exports', () => {
  const browserBytes = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'pwaManifestDeepLink.js'));
  const serverBytes = fs.readFileSync(path.join(ROOT, 'server', 'pwa-manifest-deep-link.mjs'));
  assert.equal(Buffer.compare(browserBytes, serverBytes), 0);

  assert.equal(serverMirror.PWA_MANIFEST_DEEP_LINK_VERSION, PWA_MANIFEST_DEEP_LINK_VERSION);
  assert.equal(serverMirror.PWA_MANIFEST_DEFAULT_PRESET, PWA_MANIFEST_DEFAULT_PRESET);
  assert.deepEqual([...serverMirror.PWA_MANIFEST_PRESETS], [...PWA_MANIFEST_PRESETS]);

  for (const preset of PWA_MANIFEST_PRESETS) {
    const query = `?preset=${preset}`;
    assert.deepEqual(
      serverMirror.parsePwaManifestDeepLink(query),
      parsePwaManifestDeepLink(query),
    );
    assert.equal(
      serverMirror.buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset }),
      buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset }),
    );
  }
});

test('parsePwaManifestDeepLink returns fresh default state for empty, falsy, or unrelated inputs', () => {
  const inputs = [
    '',
    '?',
    undefined,
    null,
    0,
    false,
    NaN,
    '?tab=icons',
    'mode=preview&sort=asc',
    'preset=',
  ];

  for (const input of inputs) {
    assert.deepEqual(parsePwaManifestDeepLink(input), {
      preset: PWA_MANIFEST_DEFAULT_PRESET,
    });
  }

  const first = parsePwaManifestDeepLink('');
  first.preset = 'minimal';
  first.extra = true;
  assert.deepEqual(parsePwaManifestDeepLink(''), {
    preset: PWA_MANIFEST_DEFAULT_PRESET,
  });
});

test('parsePwaManifestDeepLink accepts every valid preset case-insensitively with or without leading ?', () => {
  for (const preset of PWA_MANIFEST_PRESETS) {
    assert.deepEqual(parsePwaManifestDeepLink(`?preset=${preset}`), { preset });
    assert.deepEqual(parsePwaManifestDeepLink(`preset=${preset}`), { preset });
    assert.deepEqual(parsePwaManifestDeepLink(`?preset=${preset.toUpperCase()}`), { preset });
    assert.deepEqual(parsePwaManifestDeepLink(`preset=${preset.toUpperCase()}`), { preset });
  }

  assert.deepEqual(parsePwaManifestDeepLink('?preset=OffLine-Doc'), { preset: 'offline-doc' });
  assert.deepEqual(parsePwaManifestDeepLink('?preset=PrOdUcTiViTy'), { preset: 'productivity' });
  assert.deepEqual(parsePwaManifestDeepLink('?preset=offline%2Ddoc'), { preset: 'offline-doc' });
  assert.deepEqual(parsePwaManifestDeepLink('?preset=DaShBoArD'), { preset: 'dashboard' });
});

test('parsePwaManifestDeepLink falls back to default for unknown, padded, case-mismatched key, or prototype values', () => {
  const invalidValues = [
    '',
    'unknown',
    'offline_doc',
    'offline doc',
    ' game ',
    'game ',
    ' game',
    '0',
    '1',
    '__proto__',
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
  ];

  for (const raw of invalidValues) {
    assert.deepEqual(
      parsePwaManifestDeepLink(`?preset=${encodeURIComponent(raw)}`),
      { preset: PWA_MANIFEST_DEFAULT_PRESET },
      `expected default preset for "${raw}"`,
    );
  }

  assert.deepEqual(parsePwaManifestDeepLink('?PRESET=game'), { preset: PWA_MANIFEST_DEFAULT_PRESET });
  assert.deepEqual(parsePwaManifestDeepLink('?Preset=fitness'), { preset: PWA_MANIFEST_DEFAULT_PRESET });
  assert.deepEqual(parsePwaManifestDeepLink('??preset=game'), { preset: PWA_MANIFEST_DEFAULT_PRESET });
  assert.deepEqual(
    parsePwaManifestDeepLink(`${DEMO_ORIGIN}${DEMO_PATH}?preset=game`),
    { preset: PWA_MANIFEST_DEFAULT_PRESET },
  );
});

test('parsePwaManifestDeepLink ignores extra params and honors the first repeated preset key', () => {
  const syntheticRef = ['demo', 'tok', '01'].join('_');
  assert.deepEqual(
    parsePwaManifestDeepLink(`?view=compact&preset=portfolio&ref=${syntheticRef}&path=/tmp/demo`),
    { preset: 'portfolio' },
  );

  assert.deepEqual(
    parsePwaManifestDeepLink('?preset=game&preset=travel'),
    { preset: 'game' },
  );

  assert.deepEqual(
    parsePwaManifestDeepLink('?preset=invalid&preset=travel'),
    { preset: PWA_MANIFEST_DEFAULT_PRESET },
  );
});

test('parsePwaManifestDeepLink handles coercible objects and gracefully catches uncoercible inputs', () => {
  const validObject = {
    toString() {
      return '?preset=media';
    },
  };
  assert.deepEqual(parsePwaManifestDeepLink(validObject), { preset: 'media' });

  const throwingObject = {
    toString() {
      throw new Error('forced coercion error');
    },
  };
  assert.deepEqual(parsePwaManifestDeepLink(throwingObject), {
    preset: PWA_MANIFEST_DEFAULT_PRESET,
  });

  const nullProto = Object.create(null);
  assert.deepEqual(parsePwaManifestDeepLink(nullProto), {
    preset: PWA_MANIFEST_DEFAULT_PRESET,
  });

  assert.deepEqual(parsePwaManifestDeepLink(Symbol('preset')), {
    preset: PWA_MANIFEST_DEFAULT_PRESET,
  });
});

test('buildPwaManifestDeepLink emits preset query only for valid non-default presets', () => {
  for (const preset of PWA_MANIFEST_PRESETS) {
    const built = buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset });
    if (preset === PWA_MANIFEST_DEFAULT_PRESET) {
      assert.equal(built, `${DEMO_ORIGIN}${DEMO_PATH}`);
    } else {
      assert.equal(built, `${DEMO_ORIGIN}${DEMO_PATH}?preset=${preset}`);
    }
  }

  assert.equal(
    buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'ECOMMERCE' }),
    `${DEMO_ORIGIN}${DEMO_PATH}`,
  );
  assert.equal(
    buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'Offline-Doc' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=offline-doc`,
  );
  assert.equal(
    buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset: 'FITNESS' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=fitness`,
  );
});

test('buildPwaManifestDeepLink omits invalid presets, ignores extra options, and preserves caller opts', () => {
  const invalidPresets = [
    undefined,
    null,
    '',
    'unknown',
    ' game ',
    'offline_doc',
    42,
    false,
    '__proto__',
    'constructor',
  ];

  for (const preset of invalidPresets) {
    assert.equal(
      buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset }),
      `${DEMO_ORIGIN}${DEMO_PATH}`,
    );
  }

  assert.equal(buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH), `${DEMO_ORIGIN}${DEMO_PATH}`);
  assert.equal(buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, {}), `${DEMO_ORIGIN}${DEMO_PATH}`);
  assert.equal(buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, undefined), `${DEMO_ORIGIN}${DEMO_PATH}`);

  const opts = Object.freeze({
    preset: 'Travel',
    ignored: ['demo', 'val', '02'].join('_'),
    dir: '/home/demo',
  });
  assert.equal(
    buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, opts),
    `${DEMO_ORIGIN}${DEMO_PATH}?preset=travel`,
  );

  assert.throws(() => {
    buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, null);
  }, TypeError);
});

test('buildPwaManifestDeepLink handles empty or nullish origin and pathname segments', () => {
  assert.equal(
    buildPwaManifestDeepLink('', DEMO_PATH, { preset: 'minimal' }),
    `${DEMO_PATH}?preset=minimal`,
  );
  assert.equal(
    buildPwaManifestDeepLink(null, DEMO_PATH, { preset: 'food' }),
    `${DEMO_PATH}?preset=food`,
  );
  assert.equal(
    buildPwaManifestDeepLink(DEMO_ORIGIN, '', { preset: 'social' }),
    `${DEMO_ORIGIN}?preset=social`,
  );
  assert.equal(
    buildPwaManifestDeepLink(undefined, undefined, { preset: 'dashboard' }),
    '?preset=dashboard',
  );
  assert.equal(buildPwaManifestDeepLink(null, null), '');
  assert.equal(buildPwaManifestDeepLink('', '', { preset: 'ecommerce' }), '');
});

test('round-trip build -> URL search -> parse -> rebuild is exact and idempotent for every preset', () => {
  for (const preset of PWA_MANIFEST_PRESETS) {
    const urlStr = buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, { preset });
    const parsedUrl = new URL(urlStr);

    assert.equal(parsedUrl.origin, DEMO_ORIGIN);
    assert.equal(parsedUrl.pathname, DEMO_PATH);

    const state = parsePwaManifestDeepLink(parsedUrl.search);
    assert.deepEqual(state, { preset });

    const rebuilt = buildPwaManifestDeepLink(DEMO_ORIGIN, DEMO_PATH, state);
    assert.equal(rebuilt, urlStr);
  }
});
