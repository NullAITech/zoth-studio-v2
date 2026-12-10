import test from 'node:test';
import assert from 'node:assert/strict';

import {
  POD_MOCKUP_DEEP_LINK_VERSION,
  POD_SURFACES,
  POD_FRAMES,
  POD_BACKDROPS,
  parsePodMockupDeepLink,
  buildPodMockupDeepLink,
} from '../src/utils/podMockupDeepLink.js';

const DEMO_ORIGIN = 'https://studio.example';
const DEMO_PATH = '/tools/pod-mockup-forge';
const DEFAULT_SCENE = Object.freeze({
  surface: 'wall-art',
  frame: 'oak',
  backdrop: 'ivory',
});

test('exports version and immutable option registries', () => {
  assert.equal(POD_MOCKUP_DEEP_LINK_VERSION, '2.5.1');

  assert.deepEqual(POD_SURFACES, ['wall-art', 'apparel']);
  assert.deepEqual(POD_FRAMES, ['oak', 'walnut', 'black', 'gold']);
  assert.deepEqual(POD_BACKDROPS, ['ivory', 'plaster', 'slate', 'obsidian']);

  assert.equal(Object.isFrozen(POD_SURFACES), true);
  assert.equal(Object.isFrozen(POD_FRAMES), true);
  assert.equal(Object.isFrozen(POD_BACKDROPS), true);

  assert.throws(() => {
    POD_SURFACES.push('poster');
  }, TypeError);
  assert.throws(() => {
    POD_FRAMES[0] = 'maple';
  }, TypeError);
  assert.throws(() => {
    POD_BACKDROPS[0] = 'chalk';
  }, TypeError);
});

test('parsePodMockupDeepLink returns defaults for empty, missing, or malformed inputs', () => {
  assert.deepEqual(parsePodMockupDeepLink(), DEFAULT_SCENE);
  assert.deepEqual(parsePodMockupDeepLink(undefined), DEFAULT_SCENE);
  assert.deepEqual(parsePodMockupDeepLink(null), DEFAULT_SCENE);
  assert.deepEqual(parsePodMockupDeepLink(''), DEFAULT_SCENE);
  assert.deepEqual(parsePodMockupDeepLink('?'), DEFAULT_SCENE);
  assert.deepEqual(parsePodMockupDeepLink('?surface=&frame=&backdrop='), DEFAULT_SCENE);
  assert.deepEqual(parsePodMockupDeepLink('?other=1&unused=demo'), DEFAULT_SCENE);

  const throwingInput = {
    toString() {
      throw new Error('cannot stringify');
    },
  };
  assert.deepEqual(parsePodMockupDeepLink(throwingInput), DEFAULT_SCENE);
});

test('parsePodMockupDeepLink parses valid queries with or without leading question mark', () => {
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=apparel&frame=gold&backdrop=obsidian'),
    { surface: 'apparel', frame: 'gold', backdrop: 'obsidian' }
  );
  assert.deepEqual(
    parsePodMockupDeepLink('surface=apparel&frame=walnut&backdrop=plaster'),
    { surface: 'apparel', frame: 'walnut', backdrop: 'plaster' }
  );
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=wall%2Dart&frame=black&backdrop=slate'),
    { surface: 'wall-art', frame: 'black', backdrop: 'slate' }
  );
});

test('parsePodMockupDeepLink rejects invalid, case-mismatched, padded, and prototype values', () => {
  const syntheticInvalid = ['demo', 'val', '01'].join('_');

  assert.deepEqual(
    parsePodMockupDeepLink(`?surface=${syntheticInvalid}&frame=chrome&backdrop=neon`),
    DEFAULT_SCENE
  );
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=APPAREL&frame=Gold&backdrop=SLATE'),
    DEFAULT_SCENE
  );
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=%20apparel%20&frame=%20gold%20&backdrop=%20slate%20'),
    DEFAULT_SCENE
  );
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=__proto__&frame=constructor&backdrop=toString'),
    DEFAULT_SCENE
  );
  assert.deepEqual(
    parsePodMockupDeepLink('?__proto__=apparel&constructor=gold&toString=slate'),
    DEFAULT_SCENE
  );

  // Partial validity: valid params apply while invalid params fall back to defaults.
  assert.deepEqual(
    parsePodMockupDeepLink(`?surface=apparel&frame=${syntheticInvalid}&backdrop=obsidian`),
    { surface: 'apparel', frame: 'oak', backdrop: 'obsidian' }
  );
});

test('parsePodMockupDeepLink follows URLSearchParams first-value semantics and returns fresh objects', () => {
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=apparel&surface=wall-art&frame=gold&frame=black'),
    { surface: 'apparel', frame: 'gold', backdrop: 'ivory' }
  );
  assert.deepEqual(
    parsePodMockupDeepLink('?surface=invalid&surface=apparel'),
    DEFAULT_SCENE
  );

  const first = parsePodMockupDeepLink('?surface=apparel');
  first.surface = 'mutated';
  const second = parsePodMockupDeepLink('?surface=apparel');
  assert.equal(second.surface, 'apparel');
  assert.notEqual(first, second);
});

test('buildPodMockupDeepLink omits defaults and invalid options cleanly', () => {
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH),
    `${DEMO_ORIGIN}${DEMO_PATH}`
  );
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, {}),
    `${DEMO_ORIGIN}${DEMO_PATH}`
  );
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, DEFAULT_SCENE),
    `${DEMO_ORIGIN}${DEMO_PATH}`
  );
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      surface: 'unknown',
      frame: 'GOLD',
      backdrop: ' slate ',
      extra: 'ignored',
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}`
  );
  assert.throws(() => {
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, null);
  }, TypeError);
});

test('buildPodMockupDeepLink emits non-default params in canonical order and handles empty origin/pathname', () => {
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, { surface: 'apparel' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?surface=apparel`
  );
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, { frame: 'walnut' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?frame=walnut`
  );
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, { backdrop: 'obsidian' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?backdrop=obsidian`
  );
  assert.equal(
    buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      backdrop: 'slate',
      frame: 'black',
      surface: 'apparel',
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}?surface=apparel&frame=black&backdrop=slate`
  );

  // Relative path and nullish origin/pathname handling.
  assert.equal(
    buildPodMockupDeepLink('', DEMO_PATH, { frame: 'gold' }),
    `${DEMO_PATH}?frame=gold`
  );
  assert.equal(
    buildPodMockupDeepLink(null, undefined, { backdrop: 'plaster' }),
    '?backdrop=plaster'
  );
  assert.equal(buildPodMockupDeepLink(undefined, null, {}), '');
});

test('full cartesian round-trip and idempotence across all valid scene combinations', () => {
  let count = 0;
  for (const surface of POD_SURFACES) {
    for (const frame of POD_FRAMES) {
      for (const backdrop of POD_BACKDROPS) {
        const expected = { surface, frame, backdrop };
        const built = buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, expected);
        const parsedUrl = new URL(built);
        const parsed = parsePodMockupDeepLink(parsedUrl.search);

        assert.deepEqual(parsed, expected);
        assert.equal(buildPodMockupDeepLink(DEMO_ORIGIN, DEMO_PATH, parsed), built);
        count += 1;
      }
    }
  }
  assert.equal(count, POD_SURFACES.length * POD_FRAMES.length * POD_BACKDROPS.length);
  assert.equal(count, 32);
});
