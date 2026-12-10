import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  NETLIFY_AX_SCHEMA_VERSION,
  VALID_REDIRECT_STATUSES,
  DEFAULT_SIMULATOR_PATHS,
  DEFAULT_REPO_NETLIFY_TOML,
  BROKEN_DEMO_NETLIFY_TOML,
  BROKEN_DEMO_REDIRECTS,
  HARDENED_TEMPLATE_NETLIFY_TOML,
  HARDENED_TEMPLATE_REDIRECTS,
  HARDENED_TEMPLATE_HEADERS,
  NETLIFY_AX_PRESETS,
  OFFLINE_EDGE_FUNCTIONS,
  OFFLINE_SERVERLESS_FUNCTIONS,
  NETLIFY_AX_TAB_COUNT,
  NETLIFY_AX_PRESET_IDS,
  sha256Hex,
  redactNetlifyText,
  redactNetlifyPayload,
  detectSecretPatterns,
  parseNetlifyToml,
  parseRedirectsFile,
  parseHeadersFile,
  matchNetlifyPattern,
  analyzeRedirects,
  simulateNetlifyRequest,
  gradeFromAuditScore,
  auditNetlifyConfig,
  synthesizeNetlifyCliPlaybook,
  synthesizeHardenedConfigs,
  csvEscape,
  formatNetlifyAxExports,
  buildNetlifyAxSnapshot,
  buildOfflineNetlifyAxSnapshot,
  parseNetlifyAxDeepLink,
  buildNetlifyAxDeepLink,
} from '../src/utils/netlifyAxEngine.js';

function buildSyntheticFixtures() {
  const tail16 = ['demo', 'Tok', '0123', '4567', '8'].join('');
  const tail20 = ['demo', 'Tok', '0123', '4567', '89ab', 'c'].join('');
  const tail24 = ['demo', 'Tok', '0123', '4567', '89ab', 'cdef', '0'].join('');
  const tail32 = ['demo', 'Tok', '0123', '4567', '89ab', 'cdef', '0123', '4567', '8'].join('');
  const envVarName = ['NETLIFY', 'AUTH', 'TOKEN'].join('_');
  const pemBegin = ['-----', 'BEGIN ', 'RSA ', 'PRIVATE ', 'KEY', '-----'].join('');
  const pemEnd = ['-----', 'END ', 'RSA ', 'PRIVATE ', 'KEY', '-----'].join('');

  return {
    envVarName,
    netlifyEnvLine: `${envVarName}="${['demo', 'val', '0123456789'].join('_')}"`,
    netlifyToken: ['n', 'f', 'p', '_', tail24].join(''),
    vcsPat: ['g', 'h', 'p', '_', tail24].join(''),
    vcsOauth: ['g', 'h', 'o', '_', tail24].join(''),
    vcsFinePat: ['github', 'pat', tail24].join('_'),
    payLive: ['s', 'k', '_', 'live', '_', tail20].join(''),
    payTest: ['s', 'k', '_', 'test', '_', tail20].join(''),
    modelKey: ['s', 'k', '-', 'proj', '-', tail24].join(''),
    cloudId: ['A', 'K', 'I', 'A', 'DEMO0123456789AB'].join(''),
    mapsKey: ['A', 'I', 'z', 'a', tail32].join(''),
    authHeader: ['Bear', 'er', ' ', tail20].join(''),
    pemBegin,
    pemEnd,
    pemBlock: [pemBegin, 'SYNTHETIC_KEY_MATERIAL_DEMO', pemEnd].join('\n'),
    shortSafeId: ['demo', 'tok', '01'].join('_'),
    tail16,
  };
}

test('exported constants and frozen presets expose expected invariants', () => {
  assert.equal(NETLIFY_AX_SCHEMA_VERSION, '2.4.1');
  assert.equal(NETLIFY_AX_TAB_COUNT, 4);

  assert.ok(Object.isFrozen(VALID_REDIRECT_STATUSES));
  assert.deepEqual(VALID_REDIRECT_STATUSES, [200, 301, 302, 303, 307, 308, 404, 410, 451]);

  assert.ok(Object.isFrozen(DEFAULT_SIMULATOR_PATHS));
  assert.equal(DEFAULT_SIMULATOR_PATHS.length, 7);
  assert.ok(DEFAULT_SIMULATOR_PATHS.every((p) => typeof p === 'string' && p.startsWith('/')));

  assert.ok(Object.isFrozen(NETLIFY_AX_PRESET_IDS));
  assert.deepEqual(NETLIFY_AX_PRESET_IDS, ['repo-production', 'broken-loop-shadow', 'hardened-aeo-coop']);

  assert.ok(Object.isFrozen(NETLIFY_AX_PRESETS));
  assert.equal(NETLIFY_AX_PRESETS.length, 3);
  assert.deepEqual(
    NETLIFY_AX_PRESETS.map((p) => p.id),
    NETLIFY_AX_PRESET_IDS,
  );
  for (const preset of NETLIFY_AX_PRESETS) {
    assert.ok(Object.isFrozen(preset));
    assert.ok(preset.label.length > 0);
    assert.ok(preset.description.length > 0);
    assert.ok(preset.toml.length > 0);
  }

  for (const textConst of [
    DEFAULT_REPO_NETLIFY_TOML,
    BROKEN_DEMO_NETLIFY_TOML,
    BROKEN_DEMO_REDIRECTS,
    HARDENED_TEMPLATE_NETLIFY_TOML,
    HARDENED_TEMPLATE_REDIRECTS,
    HARDENED_TEMPLATE_HEADERS,
  ]) {
    assert.equal(typeof textConst, 'string');
    assert.ok(textConst.trim().length > 0);
  }

  assert.ok(Object.isFrozen(OFFLINE_EDGE_FUNCTIONS));
  assert.equal(OFFLINE_EDGE_FUNCTIONS.length, 1);
  assert.ok(Object.isFrozen(OFFLINE_EDGE_FUNCTIONS[0]));
  assert.equal(OFFLINE_EDGE_FUNCTIONS[0].name, 'edge-telemetry');

  assert.ok(Object.isFrozen(OFFLINE_SERVERLESS_FUNCTIONS));
  assert.equal(OFFLINE_SERVERLESS_FUNCTIONS.length, 1);
  assert.ok(Object.isFrozen(OFFLINE_SERVERLESS_FUNCTIONS[0]));
  assert.equal(OFFLINE_SERVERLESS_FUNCTIONS[0].name, 'studio-api');
});

test('sha256Hex matches Node crypto FIPS 180-4 across empty, boundary, UTF-8, and non-string inputs', () => {
  const vectors = [
    '',
    'abc',
    'The quick brown fox jumps over the lazy dog',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(63),
    'a'.repeat(64),
    'a'.repeat(128),
    'café 日本語 🚀',
  ];
  for (const input of vectors) {
    const expected = createHash('sha256').update(input, 'utf8').digest('hex');
    const actual = sha256Hex(input);
    assert.equal(actual, expected);
    assert.match(actual, /^[0-9a-f]{64}$/);
  }
  const emptyHash = createHash('sha256').update('', 'utf8').digest('hex');
  assert.equal(sha256Hex(null), emptyHash);
  assert.equal(sha256Hex(undefined), emptyHash);
  assert.equal(sha256Hex(9001), createHash('sha256').update('9001', 'utf8').digest('hex'));
});

test('redactNetlifyText redacts home directories and synthetic credentials without leaking values', () => {
  const syn = buildSyntheticFixtures();

  assert.equal(redactNetlifyText(null), '');
  assert.equal(redactNetlifyText(undefined), '');
  assert.equal(redactNetlifyText('/home/demo/sites/app/netlify.toml'), '~/sites/app/netlify.toml');
  assert.equal(redactNetlifyText('/Users/demo.dev/sites/app/dist'), '~/sites/app/dist');
  assert.equal(redactNetlifyText('/tmp/demo/build/output'), '/tmp/demo/build/output');

  const redactedEnv = redactNetlifyText(syn.netlifyEnvLine);
  assert.equal(redactedEnv, `${syn.envVarName}="[REDACTED_TOKEN]"`);

  const tokenSamples = [
    syn.netlifyToken,
    syn.vcsPat,
    syn.vcsOauth,
    syn.vcsFinePat,
    syn.payLive,
    syn.payTest,
    syn.modelKey,
    syn.cloudId,
    syn.mapsKey,
  ];
  for (const tok of tokenSamples) {
    const out = redactNetlifyText(`value=${tok}`);
    assert.equal(out, 'value=[REDACTED_TOKEN]');
    assert.ok(!out.includes(tok));
  }

  const authPrefix = ['Bear', 'er', ' '].join('');
  const redactedAuth = redactNetlifyText(`Authorization: ${syn.authHeader}`);
  assert.equal(redactedAuth, `Authorization: ${authPrefix}[REDACTED_TOKEN]`);
  assert.ok(!redactedAuth.includes(syn.tail16));

  const redactedPem = redactNetlifyText(`prefix\n${syn.pemBlock}\nsuffix`);
  assert.equal(redactedPem, 'prefix\n[REDACTED_PRIVATE_KEY]\nsuffix');
  assert.ok(!redactedPem.includes('SYNTHETIC_KEY_MATERIAL_DEMO'));

  assert.equal(redactNetlifyText(`safe=${syn.shortSafeId}`), `safe=${syn.shortSafeId}`);
});

test('redactNetlifyPayload recursively redacts nested structures without mutating input', () => {
  const syn = buildSyntheticFixtures();
  const original = {
    path: '/home/demo/repo',
    nested: {
      arr: ['/Users/demo/cache', syn.vcsPat, 42, true, null],
      header: syn.authHeader,
    },
  };
  const redacted = redactNetlifyPayload(original);

  assert.equal(redacted.path, '~/repo');
  assert.equal(redacted.nested.arr[0], '~/cache');
  assert.equal(redacted.nested.arr[1], '[REDACTED_TOKEN]');
  assert.equal(redacted.nested.arr[2], 42);
  assert.equal(redacted.nested.arr[3], true);
  assert.equal(redacted.nested.arr[4], null);
  assert.equal(redacted.nested.header, `${['Bear', 'er', ' '].join('')}[REDACTED_TOKEN]`);

  // Original input remains untouched
  assert.equal(original.path, '/home/demo/repo');
  assert.equal(original.nested.arr[1], syn.vcsPat);
});

test('detectSecretPatterns identifies all 7 detector categories with redacted previews and line numbers', () => {
  const syn = buildSyntheticFixtures();
  assert.deepEqual(detectSecretPatterns(''), []);
  assert.deepEqual(detectSecretPatterns(null), []);
  assert.deepEqual(detectSecretPatterns('NODE_VERSION = "20"\npublish = "dist"'), []);

  const doc = [
    '# clean header line',
    `A = "${syn.netlifyToken}"`,
    `B = "${syn.vcsPat}"`,
    `C = "${syn.payLive}"`,
    `D = "${syn.modelKey}"`,
    `E = "${syn.cloudId}"`,
    `F = "${syn.mapsKey}"`,
    syn.pemBegin,
  ].join('\n');

  const findings = detectSecretPatterns(doc);
  assert.deepEqual(
    findings.map((f) => ({ id: f.id, line: f.line })),
    [
      { id: 'NETLIFY_TOKEN', line: 2 },
      { id: 'GITHUB_TOKEN', line: 3 },
      { id: 'STRIPE_KEY', line: 4 },
      { id: 'OPENAI_KEY', line: 5 },
      { id: 'AWS_ACCESS_KEY', line: 6 },
      { id: 'GOOGLE_API_KEY', line: 7 },
      { id: 'PRIVATE_KEY_BLOCK', line: 8 },
    ],
  );

  for (const f of findings) {
    assert.ok(f.label.length > 0);
    assert.ok(f.preview.length <= 120);
  }
  assert.ok(!findings[0].preview.includes(syn.netlifyToken));
  assert.ok(!findings[1].preview.includes(syn.vcsPat));
  assert.ok(!findings[2].preview.includes(syn.payLive));
  assert.ok(!findings[3].preview.includes(syn.modelKey));
  assert.ok(!findings[4].preview.includes(syn.cloudId));
  assert.ok(!findings[5].preview.includes(syn.mapsKey));
});

test('parseNetlifyToml parses sections, scalars, arrays, inline tables, comments, and reports syntax errors', () => {
  const defaultParsed = parseNetlifyToml(DEFAULT_REPO_NETLIFY_TOML);
  assert.equal(defaultParsed.ok, true);
  assert.equal(defaultParsed.errors.length, 0);
  assert.equal(defaultParsed.build.publish, 'dist');
  assert.equal(defaultParsed.build.command, 'npm run build');
  assert.equal(defaultParsed.buildEnvironment.NODE_VERSION, '20');
  assert.equal(defaultParsed.functions.node_bundler, 'esbuild');
  assert.equal(defaultParsed.images.remote_images.length, 2);
  assert.equal(defaultParsed.edgeFunctions.length, 1);
  assert.equal(defaultParsed.redirects.length, 4);
  assert.equal(defaultParsed.headers.length, 8);

  const richToml = [
    '# Top comment',
    '[build]',
    '  publish = "out" # trailing comment',
    '  command = "npm run \\"build\\""',
    '  ignore = \'git diff --quiet # not a comment\'',
    '  empty_arr = []',
    '  retries = 3',
    '  ratio = -1.5',
    '  enabled = true',
    '  disabled = false',
    '  meta = { region = "us-east", timeout = 30 }',
    '[site]',
    '  name = "demo-site"',
    '[build.processing]',
    '  skip_processing = false',
    '[build.processing.css]',
    '  bundle = true',
    '[[redirects]]',
    '  from = "/old/*"',
    '  to = "/new/:splat"',
    '  status = 302',
    '  force = true',
    '[redirects.query]',
    '  id = ":id"',
    '[[headers]]',
    '  for = "/*"',
    '  [headers.values]',
    '    X-Custom = "ok # keep"',
  ].join('\n');

  const rich = parseNetlifyToml(richToml);
  assert.equal(rich.ok, true);
  assert.equal(rich.build.publish, 'out');
  assert.equal(rich.build.command, 'npm run "build"');
  assert.equal(rich.build.ignore, 'git diff --quiet # not a comment');
  assert.deepEqual(rich.build.empty_arr, []);
  assert.equal(rich.build.retries, 3);
  assert.equal(rich.build.ratio, -1.5);
  assert.equal(rich.build.enabled, true);
  assert.equal(rich.build.disabled, false);
  assert.deepEqual(rich.build.meta, { region: 'us-east', timeout: 30 });
  assert.equal(rich.site.name, 'demo-site');
  assert.equal(rich.processing['build.processing'].skip_processing, false);
  assert.equal(rich.processing['build.processing.css'].bundle, true);
  assert.equal(rich.redirects[0].status, 302);
  assert.equal(rich.redirects[0].force, true);
  assert.equal(rich.headers[0].values['X-Custom'], 'ok # keep');

  const brokenToml = [
    '[headers.values]',
    '  X-Orphan = "1"',
    '[[redirects',
    '[build',
    '[build]',
    '  missing_equals_line',
    '  empty_val = ',
    '  bad_double = "unterminated',
    "  bad_single = 'unterminated",
    '  bad_array = ["a", "b"',
  ].join('\n');

  const broken = parseNetlifyToml(brokenToml);
  assert.equal(broken.ok, false);
  assert.ok(broken.errors.length >= 7);
  assert.ok(broken.errors.some((e) => e.message.includes('[headers.values]')));
  assert.ok(broken.errors.some((e) => e.message.includes('Unclosed array-of-tables')));
  assert.ok(broken.errors.some((e) => e.message.includes('Unclosed table header')));
  assert.ok(broken.errors.some((e) => e.message.includes('Invalid key/value assignment')));
  assert.ok(broken.errors.some((e) => e.message.includes('Missing value')));
  assert.ok(broken.errors.some((e) => e.message.includes('Unterminated double-quoted')));
  assert.ok(broken.errors.some((e) => e.message.includes('Unterminated single-quoted')));
  assert.ok(broken.errors.some((e) => e.message.includes('Unterminated array')));

  const empty = parseNetlifyToml(null);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.redirects, []);
  assert.deepEqual(empty.headers, []);
});

test('parseRedirectsFile parses valid rules, force flags, query params, and flags errors', () => {
  const clean = parseRedirectsFile(HARDENED_TEMPLATE_REDIRECTS);
  assert.equal(clean.ok, true);
  assert.equal(clean.rules.length, 4);
  assert.equal(clean.rules[0].from, '/api/studio/*');
  assert.equal(clean.rules[0].status, 200);
  assert.equal(clean.rules[3].from, '/*');

  const mixed = parseRedirectsFile([
    '# comment line',
    '',
    '/legacy /modern',
    '/forced /target 302!',
    '/query-route /dest id=:id 301',
    '/only-one-token',
    '/bad-code /dest NOT_A_STATUS',
  ].join('\n'));

  assert.equal(mixed.ok, false);
  assert.equal(mixed.rules.length, 4);
  assert.equal(mixed.rules[0].status, 301);
  assert.equal(mixed.rules[0].force, false);
  assert.equal(mixed.rules[1].status, 302);
  assert.equal(mixed.rules[1].force, true);
  assert.equal(mixed.rules[2].from, '/query-route');
  assert.equal(mixed.errors.length, 2);
  assert.equal(mixed.errors[0].line, 6);
  assert.equal(mixed.errors[1].line, 7);

  assert.deepEqual(parseRedirectsFile(undefined), { ok: true, rules: [], errors: [] });
});

test('parseHeadersFile parses multi-block _headers, URLs, and flags orphan or malformed lines', () => {
  const clean = parseHeadersFile(HARDENED_TEMPLATE_HEADERS);
  assert.equal(clean.ok, true);
  assert.equal(clean.errors.length, 0);
  assert.equal(clean.blocks.length, 5);
  assert.equal(clean.blocks[0].for, '/*');
  assert.equal(clean.blocks[0].values['X-Frame-Options'], 'SAMEORIGIN');
  assert.equal(clean.blocks[1].for, '/assets/*');

  const mixed = parseHeadersFile([
    '  X-Before-Block: bad',
    'https://demo.example/*',
    '  Cache-Control: no-store',
    '  MissingColonLine',
  ].join('\n'));

  assert.equal(mixed.ok, false);
  assert.equal(mixed.blocks.length, 1);
  assert.equal(mixed.blocks[0].for, 'https://demo.example/*');
  assert.equal(mixed.blocks[0].values['Cache-Control'], 'no-store');
  assert.equal(mixed.errors.length, 2);
  assert.equal(mixed.errors[0].line, 1);
  assert.equal(mixed.errors[1].line, 4);

  assert.deepEqual(parseHeadersFile(null), { ok: true, blocks: [], errors: [] });
});

test('matchNetlifyPattern handles wildcards, prefix splats, named params, exact matches, and normalization', () => {
  assert.deepEqual(matchNetlifyPattern('', '/anything'), { matched: false, splat: '', params: {} });

  assert.deepEqual(matchNetlifyPattern('/*', '/a/b/c'), { matched: true, splat: 'a/b/c', params: {} });
  assert.deepEqual(matchNetlifyPattern('*', '/'), { matched: true, splat: '', params: {} });

  assert.deepEqual(matchNetlifyPattern('/api/studio/*', '/api/studio/status'), {
    matched: true,
    splat: 'status',
    params: {},
  });
  assert.deepEqual(matchNetlifyPattern('/api/studio/*', '/api/studio'), {
    matched: true,
    splat: '',
    params: {},
  });
  assert.deepEqual(matchNetlifyPattern('/api/studio/*', '/api/studio2/status'), {
    matched: false,
    splat: '',
    params: {},
  });

  assert.deepEqual(matchNetlifyPattern('/users/:id/posts/:slug', '/users/42/posts/hello-world'), {
    matched: true,
    splat: '',
    params: { id: '42', slug: 'hello-world' },
  });
  assert.deepEqual(matchNetlifyPattern('/users/:id/posts/:slug', '/users/42/posts'), {
    matched: false,
    splat: '',
    params: {},
  });
  assert.deepEqual(matchNetlifyPattern('/users/:id/posts/:slug', '/members/42/posts/hello'), {
    matched: false,
    splat: '',
    params: {},
  });

  assert.deepEqual(matchNetlifyPattern('/hub', '/hub/?ref=nav#top'), { matched: true, splat: '', params: {} });
  assert.deepEqual(matchNetlifyPattern('/hub', '/hubs'), { matched: false, splat: '', params: {} });
});

test('analyzeRedirects detects clean configs, self-redirects, cycles, splat shadowing, and invalid statuses', () => {
  const empty = analyzeRedirects(null);
  assert.equal(empty.totalRules, 0);
  assert.equal(empty.clean, true);
  assert.equal(empty.hasLoops, false);
  assert.equal(empty.hasSpaFallback, false);

  const prod = analyzeRedirects(parseNetlifyToml(DEFAULT_REPO_NETLIFY_TOML).redirects);
  assert.equal(prod.clean, true);
  assert.equal(prod.hasLoops, false);
  assert.equal(prod.hasSpaFallback, true);
  assert.equal(prod.spaFallbackRule.from, '/*');
  assert.equal(prod.spaFallbackRule.to, '/index.html');

  const brokenRules = [
    ...parseNetlifyToml(BROKEN_DEMO_NETLIFY_TOML).redirects,
    ...parseRedirectsFile(BROKEN_DEMO_REDIRECTS).rules,
  ];
  const broken = analyzeRedirects(brokenRules);
  assert.equal(broken.clean, false);
  assert.equal(broken.hasLoops, true);
  assert.equal(broken.selfRedirects.length, 1);
  assert.equal(broken.selfRedirects[0].from, '/self-loop');
  assert.equal(broken.cycles.length, 2);
  assert.ok(broken.shadowedRules.length >= 2);
  assert.deepEqual(
    broken.invalidStatuses.map((x) => x.status),
    [999],
  );

  // 3-node cycle reported once canonically; external redirect ignored for cycle graph
  const threeCycle = analyzeRedirects([
    { line: 1, source: '_redirects', from: '/a', to: '/b', status: 301 },
    { line: 2, source: '_redirects', from: '/b', to: '/c', status: 302 },
    { line: 3, source: '_redirects', from: '/c', to: '/a', status: 307 },
    { line: 4, source: '_redirects', from: '/ext', to: 'https://demo.example/ext', status: 301 },
  ]);
  assert.equal(threeCycle.hasLoops, true);
  assert.equal(threeCycle.cycles.length, 1);
  assert.deepEqual(threeCycle.cycles[0], ['/a', '/b', '/c', '/a']);
});

test('simulateNetlifyRequest traces Edge, Serverless, redirects, SPA fallback, static assets, loops, and headers', () => {
  const prodToml = parseNetlifyToml(DEFAULT_REPO_NETLIFY_TOML);

  const edgeSim = simulateNetlifyRequest({ path: '/api/edge/telemetry?fmt=json', parsedToml: prodToml });
  assert.equal(edgeSim.ok, true);
  assert.equal(edgeSim.requestPath, '/api/edge/telemetry');
  assert.equal(edgeSim.queryString, 'fmt=json');
  assert.equal(edgeSim.resolutionType, 'EDGE_FUNCTION_INTERCEPT');
  assert.equal(edgeSim.matchedEdgeFunctions.length, 2);
  assert.equal(edgeSim.effectiveHeaders['Cross-Origin-Opener-Policy']?.value, 'same-origin');
  assert.match(edgeSim.receiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(
    edgeSim.receiptSha256,
    simulateNetlifyRequest({ path: '/api/edge/telemetry?fmt=json', parsedToml: prodToml }).receiptSha256,
  );

  const fnSim = simulateNetlifyRequest({ path: '/api/studio/status', parsedToml: prodToml });
  assert.equal(fnSim.ok, true);
  assert.equal(fnSim.resolutionType, 'SERVERLESS_FUNCTION_PROXY');
  assert.equal(fnSim.finalStatus, 200);
  assert.equal(fnSim.finalTarget, '/.netlify/functions/studio-api/status');
  assert.equal(fnSim.matchedServerlessFunction?.name, 'studio-api');
  assert.equal(fnSim.matchedServerlessFunction?.subpath, 'status');

  const redirectSim = simulateNetlifyRequest({ path: '/hub/tools', parsedToml: prodToml });
  assert.equal(redirectSim.ok, true);
  assert.equal(redirectSim.resolutionType, 'HTTP_REDIRECT');
  assert.equal(redirectSim.redirectChain[0].status, 301);
  assert.equal(redirectSim.redirectChain[0].resolvedTarget, '/tools');

  const spaSim = simulateNetlifyRequest({ path: '/workstations/netlify-ax', parsedToml: prodToml });
  assert.equal(spaSim.ok, true);
  assert.equal(spaSim.resolutionType, 'SPA_REWRITE_FALLBACK');
  assert.equal(spaSim.finalTarget, '/index.html');
  assert.equal(spaSim.finalStatus, 200);

  const staticToml = parseNetlifyToml('[build]\n  publish = "dist"\n');
  const staticHeaders = parseHeadersFile('/*\n  X-Frame-Options: DENY\n/assets/*\n  Cache-Control: public, max-age=60\n');
  const staticSim = simulateNetlifyRequest({
    path: '/assets/app.js',
    parsedToml: staticToml,
    parsedHeaders: staticHeaders,
    edgeFunctionsManifest: [],
  });
  assert.equal(staticSim.ok, true);
  assert.equal(staticSim.resolutionType, 'STATIC_ASSET_OR_PRERENDERED');
  assert.equal(staticSim.matchedHeaderBlocks.length, 2);
  assert.equal(staticSim.effectiveHeaders['X-Frame-Options']?.value, 'DENY');
  assert.equal(staticSim.effectiveHeaders['Cache-Control']?.value, 'public, max-age=60');

  // Named parameter rewrite + external redirect termination
  const paramRedirects = parseRedirectsFile(
    '/blog/:year/:slug /archive/:year/:slug 302\n/archive/:year/:slug https://demo.example/:year/:slug 301\n',
  );
  const paramSim = simulateNetlifyRequest({
    path: '/blog/2026/edge-guide',
    parsedToml: staticToml,
    parsedRedirects: paramRedirects,
    edgeFunctionsManifest: [],
  });
  assert.equal(paramSim.ok, true);
  assert.equal(paramSim.resolutionType, 'HTTP_REDIRECT');
  assert.equal(paramSim.redirectChain.length, 2);
  assert.equal(paramSim.finalTarget, 'https://demo.example/2026/edge-guide');

  // Circular loop produces 508 REDIRECT_LOOP_ERROR
  const brokenToml = parseNetlifyToml(BROKEN_DEMO_NETLIFY_TOML);
  const loopSim = simulateNetlifyRequest({ path: '/alpha', parsedToml: brokenToml, edgeFunctionsManifest: [] });
  assert.equal(loopSim.ok, false);
  assert.equal(loopSim.cycleDetected, true);
  assert.equal(loopSim.resolutionType, 'REDIRECT_LOOP_ERROR');
  assert.equal(loopSim.finalStatus, 508);

  // Default call with no arguments works cleanly
  const defaultSim = simulateNetlifyRequest();
  assert.equal(defaultSim.ok, true);
  assert.equal(defaultSim.requestPath, '/api/edge/telemetry');
});

test('gradeFromAuditScore maps score thresholds accurately', () => {
  const cases = [
    [100, 'A+'],
    [95, 'A+'],
    [94, 'A'],
    [90, 'A'],
    [89, 'B'],
    [82, 'B'],
    [81, 'C'],
    [70, 'C'],
    [69, 'D'],
    [55, 'D'],
    [54, 'F'],
    [0, 'F'],
  ];
  for (const [score, expected] of cases) {
    assert.equal(gradeFromAuditScore(score), expected);
  }
});

test('auditNetlifyConfig evaluates 14 guardrails across hardened, broken, secret-bearing, and repoContext configs', () => {
  const hardened = auditNetlifyConfig({ toml: HARDENED_TEMPLATE_NETLIFY_TOML });
  assert.equal(hardened.ok, true);
  assert.equal(hardened.summary.totalChecks, 14);
  assert.equal(hardened.summary.passCount, 14);
  assert.equal(hardened.summary.warnCount, 0);
  assert.equal(hardened.summary.failCount, 0);
  assert.equal(hardened.summary.score, 100);
  assert.equal(hardened.summary.grade, 'A+');
  assert.match(hardened.receiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(
    hardened.receiptSha256,
    auditNetlifyConfig({ toml: HARDENED_TEMPLATE_NETLIFY_TOML }).receiptSha256,
  );

  const broken = auditNetlifyConfig({
    toml: BROKEN_DEMO_NETLIFY_TOML,
    redirects: BROKEN_DEMO_REDIRECTS,
  });
  const byId = Object.fromEntries(broken.checks.map((c) => [c.id, c]));
  assert.equal(byId.BUILD_COMMAND_CONFIGURED.status, 'WARN');
  assert.equal(byId.REDIRECT_LOOP_GUARD.status, 'FAIL');
  assert.equal(byId.REDIRECT_SHADOW_GUARD.status, 'FAIL');
  assert.equal(byId.NODE_VERSION_PINNED.status, 'FAIL');
  assert.equal(byId.SECURITY_HEADERS_CORE.status, 'FAIL');
  assert.equal(byId.COOP_COEP_ENCLAVE.status, 'WARN');
  assert.equal(byId.IMMUTABLE_CACHE_POLICY.status, 'WARN');
  assert.equal(byId.EDGE_SERVERLESS_BUNDLER.status, 'WARN');
  assert.ok(broken.summary.score < 60);

  // Secret pattern hygiene FAIL + redaction
  const syn = buildSyntheticFixtures();
  const leakyToml = `${HARDENED_TEMPLATE_NETLIFY_TOML}\n[build.environment]\n  ${syn.netlifyEnvLine}\n`;
  const leaky = auditNetlifyConfig({ toml: leakyToml });
  const leakySec = leaky.checks.find((c) => c.id === 'SECRET_PATTERN_HYGIENE');
  assert.equal(leakySec.status, 'FAIL');
  assert.ok(leaky.summary.secretFindingsCount >= 1);
  assert.ok(!JSON.stringify(leaky).includes(syn.netlifyEnvLine));

  // repoContext: missing discovery files -> WARN; oversized dist files -> WARN; distSummary info included
  const withRepoCtx = auditNetlifyConfig({
    toml: HARDENED_TEMPLATE_NETLIFY_TOML,
    repoContext: {
      discoveryFiles: {
        'robots.txt': { present: true },
        'sitemap.xml': { present: true },
        'llms.txt': { present: false },
        'ai.txt': { present: true },
        '.well-known/mcp.json': { present: true },
      },
      distSummary: {
        fileCount: 48,
        totalMiB: 38.4,
        oversizedFiles: [{ path: 'dist/installer.bin', sizeMiB: 34.2 }],
      },
    },
  });
  const ctxMap = Object.fromEntries(withRepoCtx.checks.map((c) => [c.id, c]));
  assert.match(ctxMap.PUB_DIR_CONFIGURED.message, /48 files/);
  assert.equal(ctxMap.AEO_SEO_DISCOVERY.status, 'WARN');
  assert.match(ctxMap.AEO_SEO_DISCOVERY.message, /llms\.txt/);
  assert.equal(ctxMap.SECRET_PATTERN_HYGIENE.status, 'WARN');
  assert.match(ctxMap.SECRET_PATTERN_HYGIENE.message, /30 MiB/);

  // Minimal empty config hits missing publish, missing command, missing SPA fallback, syntax errors
  const emptyBroken = auditNetlifyConfig({ toml: '[build\n  x = "unclosed' });
  const emptyMap = Object.fromEntries(emptyBroken.checks.map((c) => [c.id, c]));
  assert.equal(emptyMap.PUB_DIR_CONFIGURED.status, 'FAIL');
  assert.equal(emptyMap.BUILD_COMMAND_CONFIGURED.status, 'FAIL');
  assert.equal(emptyMap.TOML_SYNTAX_VALID.status, 'FAIL');
  assert.equal(emptyMap.SPA_FALLBACK_PRESENT.status, 'WARN');
});

test('synthesizeNetlifyCliPlaybook produces copy-only commands and sanitizes shell metacharacters', () => {
  const playbook = synthesizeNetlifyCliPlaybook({
    siteName: 'demo-site; rm -rf /',
    envKey: 'custom_key$(id)',
    envValue: 'v20`whoami`',
    functionName: 'edge-fn && ls',
  });

  assert.equal(playbook.readOnlyCopyOnly, true);
  assert.equal(playbook.siteName, 'demo-siterm-rf/');
  assert.equal(playbook.commands.length, 8);
  assert.match(playbook.receiptSha256, /^[0-9a-f]{64}$/);

  const envCmd = playbook.commands.find((c) => c.id === 'env-set');
  assert.equal(envCmd.command, 'netlify env:set CUSTOM_KEYID v20whoami');
  assert.ok(!envCmd.command.includes(';'));
  assert.ok(!envCmd.command.includes('$('));
  assert.ok(!envCmd.command.includes('`'));
  assert.ok(playbook.commands.every((c) => !/netlify\s+deploy\s+--prod/i.test(c.command)));

  // Inputs that strip completely fall back to safe defaults
  const fallback = synthesizeNetlifyCliPlaybook({
    siteName: '   ;;;   ',
    envKey: '!!!',
    envValue: '   ',
    functionName: '$$$',
  });
  assert.equal(fallback.siteName, 'zoth-studio-v2');
  assert.equal(fallback.commands.find((c) => c.id === 'env-set').command, 'netlify env:set NODE_VERSION 20');
});

test('synthesizeHardenedConfigs generates customized 100/100 hardened templates with verified receipt', () => {
  const cfg = synthesizeHardenedConfigs({
    publishDir: 'build',
    buildCommand: 'npm run "prod"\n&& bad',
    nodeVersion: '22.4.0',
    domain: 'app.demo.example',
  });

  assert.match(cfg.toml, /publish = "build"/);
  assert.match(cfg.toml, /command = "npm run prod&& bad"/);
  assert.match(cfg.toml, /NODE_VERSION = "22\.4\.0"/);
  assert.match(cfg.toml, /https:\/\/app\.demo\.example/);
  assert.equal(cfg.redirects, HARDENED_TEMPLATE_REDIRECTS);
  assert.equal(cfg.headers, HARDENED_TEMPLATE_HEADERS);
  assert.equal(
    cfg.receiptSha256,
    sha256Hex(`${cfg.toml}\n${cfg.redirects}\n${cfg.headers}`),
  );

  const audit = auditNetlifyConfig({ toml: cfg.toml });
  assert.equal(audit.summary.score, 100);
  assert.equal(audit.summary.grade, 'A+');
  assert.equal(audit.summary.failCount, 0);
});

test('csvEscape neutralizes spreadsheet formulas, quotes special chars, and redacts sensitive text', () => {
  const syn = buildSyntheticFixtures();

  assert.equal(csvEscape('plain'), 'plain');
  assert.equal(csvEscape('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvEscape('+1+1'), "'+1+1");
  assert.equal(csvEscape('-cmd'), "'-cmd");
  assert.equal(csvEscape('@macro'), "'@macro");
  assert.equal(csvEscape('\tindented'), "'\tindented");
  assert.equal(csvEscape('has, comma'), '"has, comma"');
  assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
  assert.equal(csvEscape('line1\nline2'), '"line1\nline2"');
  assert.equal(csvEscape('/home/demo/secrets.txt'), '~/secrets.txt');
  assert.equal(csvEscape(syn.vcsPat), '[REDACTED_TOKEN]');
  assert.equal(csvEscape(null), '');
  assert.equal(csvEscape(123), '123');
});

test('formatNetlifyAxExports produces deterministic JSON, Markdown, CSV, and redacted TOML with receipts', () => {
  const syn = buildSyntheticFixtures();
  const dirtyToml = `${DEFAULT_REPO_NETLIFY_TOML}\n# path /home/demo/site token ${syn.vcsPat}\n`;

  const exported = formatNetlifyAxExports({
    snapshot: { mode: 'LIVE_LOOPBACK', netlifyCli: { version: 'netlify-cli/17.0.0' } },
    tomlText: dirtyToml,
  });

  assert.match(exported.receiptSha256, /^[0-9a-f]{64}$/);
  assert.ok(!exported.toml.includes('/home/demo'));
  assert.ok(!exported.toml.includes(syn.vcsPat));
  assert.ok(exported.toml.includes('~/site'));
  assert.ok(exported.toml.includes('[REDACTED_TOKEN]'));

  const parsedJson = JSON.parse(exported.json);
  assert.equal(parsedJson.schemaVersion, NETLIFY_AX_SCHEMA_VERSION);
  assert.equal(parsedJson.mode, 'LIVE_LOOPBACK');
  assert.equal(parsedJson.netlifyCliVersion, 'netlify-cli/17.0.0');
  assert.equal(parsedJson.receiptSha256, exported.receiptSha256);

  const csvLines = exported.csv.split('\n');
  assert.equal(csvLines[0], 'check_id,category,name,status,weight,message,fix_patch');
  assert.equal(csvLines.length, 15);

  assert.match(exported.markdown, /# Zoth Netlify AX & Serverless Edge Audit Dossier/);
  assert.match(exported.markdown, new RegExp(exported.receiptSha256));
  assert.match(exported.markdown, /Engineered by Neal Frazier Tech/);
});

test('buildNetlifyAxSnapshot and buildOfflineNetlifyAxSnapshot enforce read-only boundaries and redaction', () => {
  const syn = buildSyntheticFixtures();
  const snap = buildNetlifyAxSnapshot({
    mode: 'LIVE_LOOPBACK',
    checkedAt: '2026-12-10T00:00:00.000Z',
    netlifyCli: { installed: true, version: '  17.30.0  ' },
    tomlText: DEFAULT_REPO_NETLIFY_TOML,
    offlineNotice: `Loaded from /home/demo/project with ${syn.vcsPat}`,
  });

  assert.equal(snap.ok, true);
  assert.equal(snap.readOnly, true);
  assert.deepEqual(snap.securityBoundary, {
    readsNetlifyCredentials: false,
    readsDotEnvFiles: false,
    remoteDeployMutations: false,
    loopbackOnly: true,
  });
  assert.equal(snap.netlifyCli.installed, true);
  assert.equal(snap.netlifyCli.version, '17.30.0');
  assert.equal(snap.offlineNotice, 'Loaded from ~/project with [REDACTED_TOKEN]');
  assert.match(snap.receiptSha256, /^[0-9a-f]{64}$/);

  const offlineA = buildOfflineNetlifyAxSnapshot();
  const offlineB = buildOfflineNetlifyAxSnapshot();
  assert.equal(offlineA.mode, 'BROWSER_OFFLINE_FALLBACK');
  assert.equal(offlineA.netlifyCli.installed, false);
  assert.equal(offlineA.netlifyCli.version, 'offline-browser-mode');
  assert.equal(offlineA.distSummary.fileCount, 162);
  assert.equal(offlineA.audit.summary.totalChecks, 14);
  assert.equal(offlineA.receiptSha256, offlineB.receiptSha256);
});

test('parseNetlifyAxDeepLink and buildNetlifyAxDeepLink validate bounds and round-trip cleanly', () => {
  assert.deepEqual(parseNetlifyAxDeepLink(''), { tab: 0, preset: 'repo-production' });
  assert.deepEqual(parseNetlifyAxDeepLink(null), { tab: 0, preset: 'repo-production' });
  assert.deepEqual(parseNetlifyAxDeepLink('?tab=2&preset=broken-loop-shadow'), {
    tab: 2,
    preset: 'broken-loop-shadow',
  });
  assert.deepEqual(parseNetlifyAxDeepLink('?tab=3&preset=hardened-aeo-coop'), {
    tab: 3,
    preset: 'hardened-aeo-coop',
  });

  // Out-of-bounds tab and unknown preset clamp to defaults
  assert.deepEqual(parseNetlifyAxDeepLink('?tab=-1&preset=unknown'), { tab: 0, preset: 'repo-production' });
  assert.deepEqual(parseNetlifyAxDeepLink('?tab=4&preset=unknown'), { tab: 0, preset: 'repo-production' });
  assert.deepEqual(parseNetlifyAxDeepLink('?tab=abc&preset=repo-production'), { tab: 0, preset: 'repo-production' });

  // Builder omits defaults and invalid params
  assert.equal(
    buildNetlifyAxDeepLink('https://demo.example', '/workstations/netlify-ax', { tab: 0, preset: 'repo-production' }),
    'https://demo.example/workstations/netlify-ax',
  );
  assert.equal(
    buildNetlifyAxDeepLink('https://demo.example', '/workstations/netlify-ax', { tab: 99, preset: 'nope' }),
    'https://demo.example/workstations/netlify-ax',
  );

  const built = buildNetlifyAxDeepLink('https://demo.example', '/workstations/netlify-ax', {
    tab: 2,
    preset: 'hardened-aeo-coop',
  });
  assert.equal(built, 'https://demo.example/workstations/netlify-ax?tab=2&preset=hardened-aeo-coop');
  const parsedBack = parseNetlifyAxDeepLink(new URL(built).search);
  assert.deepEqual(parsedBack, { tab: 2, preset: 'hardened-aeo-coop' });
});
