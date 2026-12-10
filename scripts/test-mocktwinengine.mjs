import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  AMT_ENGINE_VERSION,
  USD_PER_1K_TOKENS,
  CHAOS_CODES,
  PROVIDER_BASES,
  providerBaseUrl,
  estimateTokens,
  usdForTokens,
  samplePath,
  toTemplatePath,
  templateToRegExp,
  resolveMatch,
  parseResponseBody,
  validateCustomRoute,
  generateMswCode,
  generatePytestCode,
} from '../src/utils/mockTwinEngine.js';

const LOOPBACK_HOST = ['127', '0', '0', '1'].join('.');
const SYNTHETIC_MARKER = ['demo', 'tok', '01'].join('_');

describe('mockTwinEngine constants', () => {
  it('exports expected engine version and token pricing', () => {
    assert.equal(AMT_ENGINE_VERSION, '2.9.0');
    assert.equal(USD_PER_1K_TOKENS, 0.005);
  });

  it('exports expected chaos HTTP status mappings', () => {
    assert.deepEqual(CHAOS_CODES, {
      '429_rate_limit': 429,
      '500_internal_error': 500,
      '503_service_unavailable': 503,
      'timeout_hang': 504,
    });
  });

  it('exports valid provider base URLs', () => {
    assert.equal(PROVIDER_BASES.openai, 'https://api.openai.com');
    assert.equal(PROVIDER_BASES.anthropic, 'https://api.anthropic.com');

    const ollamaUrl = new URL(PROVIDER_BASES.ollama);
    assert.equal(ollamaUrl.protocol, 'http:');
    assert.equal(ollamaUrl.hostname, LOOPBACK_HOST);
    assert.equal(ollamaUrl.port, '11434');

    const customUrl = new URL(PROVIDER_BASES.custom);
    assert.equal(customUrl.protocol, 'http:');
    assert.equal(customUrl.hostname, LOOPBACK_HOST);
    assert.equal(customUrl.port, '8097');
  });
});

describe('providerBaseUrl', () => {
  it('resolves explicit providers case-insensitively', () => {
    assert.equal(providerBaseUrl({ provider: 'OpenAI', path: '/custom' }), PROVIDER_BASES.openai);
    assert.equal(providerBaseUrl({ provider: 'ANTHROPIC', path: '/custom' }), PROVIDER_BASES.anthropic);
    assert.equal(providerBaseUrl({ provider: 'OlLaMa', path: '/custom' }), PROVIDER_BASES.ollama);
    assert.equal(providerBaseUrl({ provider: 'custom', path: '/custom' }), PROVIDER_BASES.custom);
  });

  it('infers provider from canonical path prefixes when provider is absent or custom', () => {
    assert.equal(providerBaseUrl({ path: '/v1/messages' }), PROVIDER_BASES.anthropic);
    assert.equal(providerBaseUrl({ path: '/v1/messages/count_tokens' }), PROVIDER_BASES.anthropic);
    assert.equal(providerBaseUrl({ path: '/api/generate' }), PROVIDER_BASES.ollama);
    assert.equal(providerBaseUrl({ path: '/api/generate/stream' }), PROVIDER_BASES.ollama);
    assert.equal(providerBaseUrl({ path: '/v1/chat/completions' }), PROVIDER_BASES.openai);
    assert.equal(providerBaseUrl({ path: '/v1/embeddings' }), PROVIDER_BASES.openai);
    assert.equal(providerBaseUrl({ path: '/v1/models' }), PROVIDER_BASES.openai);
  });

  it('applies documented precedence when provider and path differ', () => {
    assert.equal(
      providerBaseUrl({ provider: 'anthropic', path: '/v1/chat/completions' }),
      PROVIDER_BASES.anthropic,
    );
    assert.equal(
      providerBaseUrl({ provider: 'openai', path: '/v1/messages' }),
      PROVIDER_BASES.anthropic,
    );
    assert.equal(
      providerBaseUrl({ provider: 'openai', path: '/api/generate' }),
      PROVIDER_BASES.ollama,
    );
  });

  it('falls back to custom base for unknown providers, missing inputs, or unmatched paths', () => {
    assert.equal(providerBaseUrl(null), PROVIDER_BASES.custom);
    assert.equal(providerBaseUrl(undefined), PROVIDER_BASES.custom);
    assert.equal(providerBaseUrl({}), PROVIDER_BASES.custom);
    assert.equal(providerBaseUrl({ provider: 'unknown', path: '/v2/tools' }), PROVIDER_BASES.custom);
  });
});

describe('estimateTokens and usdForTokens', () => {
  it('returns 0 for null and undefined inputs', () => {
    assert.equal(estimateTokens(null), 0);
    assert.equal(estimateTokens(undefined), 0);
  });

  it('estimates tokens at ~4 characters per token with a minimum of 1', () => {
    assert.equal(estimateTokens(''), 1);
    assert.equal(estimateTokens('a'), 1);
    assert.equal(estimateTokens('abcd'), 1);
    assert.equal(estimateTokens('abcde'), 2);
    assert.equal(estimateTokens('abcdefgh'), 2);
    assert.equal(estimateTokens('abcdefghi'), 3);
    assert.equal(estimateTokens('x'.repeat(400)), 100);
  });

  it('serializes non-string values via JSON.stringify before estimating', () => {
    assert.equal(estimateTokens({ ok: true }), 3); // '{"ok":true}' (11 chars -> 3)
    assert.equal(estimateTokens([1, 2, 3]), 2); // '[1,2,3]' (7 chars -> 2)
    assert.equal(estimateTokens(0), 1);
    assert.equal(estimateTokens(false), 2); // 'false' (5 chars -> 2)
  });

  it('computes USD cost rounded to 5 decimal places', () => {
    assert.equal(usdForTokens(0), 0);
    assert.equal(usdForTokens(1), 0.00001);
    assert.equal(usdForTokens(200), 0.001);
    assert.equal(usdForTokens(1000), 0.005);
    assert.equal(usdForTokens(1_000_000), 5);
    assert.equal(typeof usdForTokens(333), 'number');
    assert.equal(usdForTokens(333), 0.00167);
  });
});

describe('samplePath, toTemplatePath, and templateToRegExp', () => {
  it('replaces all {param} placeholders in samplePath with 42', () => {
    assert.equal(samplePath('/v1/items/{id}'), '/v1/items/42');
    assert.equal(samplePath('/orgs/{org}/repos/{repo}/runs/{run_id}'), '/orgs/42/repos/42/runs/42');
    assert.equal(samplePath('/v1/static/path'), '/v1/static/path');
    assert.equal(samplePath(''), '/');
    assert.equal(samplePath(null), '/');
    assert.equal(samplePath(undefined), '/');
  });

  it('converts MSW :param paths to {param} templates and strips query strings', () => {
    assert.equal(toTemplatePath('/v1/items/:id'), '/v1/items/{id}');
    assert.equal(toTemplatePath('/orgs/:org_1/items/:itemId2?limit=10&sort=asc'), '/orgs/{org_1}/items/{itemId2}');
    assert.equal(toTemplatePath('/v1/already/{templated}?foo=bar'), '/v1/already/{templated}');
    assert.equal(toTemplatePath('/v1/port/:123/literal'), '/v1/port/:123/literal');
    assert.equal(toTemplatePath(''), '/');
    assert.equal(toTemplatePath(null), '/');
  });

  it('returns null from templateToRegExp when no template parameters exist', () => {
    assert.equal(templateToRegExp('/v1/chat/completions'), null);
    assert.equal(templateToRegExp('/v1/items?id={ignored}'), null);
    assert.equal(templateToRegExp(''), null);
    assert.equal(templateToRegExp(null), null);
  });

  it('builds strict single-segment regexes and escapes literal regex metacharacters', () => {
    const simple = templateToRegExp('/v1/files/{id}');
    assert.ok(simple instanceof RegExp);
    assert.equal(simple.test('/v1/files/abc-123'), true);
    assert.equal(simple.test('/v1/files/'), false);
    assert.equal(simple.test('/v1/files/a/b'), false);
    assert.equal(simple.test('/prefix/v1/files/abc'), false);
    assert.equal(simple.test('/v1/files/abc/extra'), false);

    const escaped = templateToRegExp('/v1.0/items+all/{id}.json?draft=1');
    assert.ok(escaped instanceof RegExp);
    assert.equal(escaped.test('/v1.0/items+all/report_7.json'), true);
    assert.equal(escaped.test('/v1X0/items+all/report_7.json'), false);
    assert.equal(escaped.test('/v1.0/items+all/report_7Xjson'), false);

    const multi = templateToRegExp('/orgs/{org}/runs/{runId}');
    const m = multi.exec('/orgs/acme/runs/run_99');
    assert.ok(m);
    assert.equal(m[1], 'acme');
    assert.equal(m[2], 'run_99');
  });
});

describe('resolveMatch', () => {
  const routes = [
    { id: 'r-chat', method: 'POST', path: '/v1/chat/completions' },
    { id: 'r-model-get', method: 'GET', path: '/v1/models/{model_id}' },
    { id: 'r-model-del', method: 'DELETE', path: '/v1/models/{model_id}' },
    { id: 'r-any', method: '*', path: '/v1/health' },
    { id: 'r-any-tmpl', method: '*', path: '/v1/echo/{slug}' },
  ];

  it('matches EXACT routes case-insensitively and ignores query strings', () => {
    const res = resolveMatch('post', '/v1/chat/completions?stream=false', routes);
    assert.equal(res.tier, 'EXACT');
    assert.equal(res.route.id, 'r-chat');
  });

  it('matches TEMPLATE routes with concrete segments and query strings', () => {
    const res = resolveMatch('get', '/v1/models/demo-model-v1?detail=full', routes);
    assert.equal(res.tier, 'TEMPLATE');
    assert.equal(res.route.id, 'r-model-get');

    const del = resolveMatch('DELETE', '/v1/models/demo-model-v1', routes);
    assert.equal(del.tier, 'TEMPLATE');
    assert.equal(del.route.id, 'r-model-del');
  });

  it('supports wildcard (*) method for both EXACT and TEMPLATE routes', () => {
    const exactWild = resolveMatch('PATCH', '/v1/health', routes);
    assert.equal(exactWild.tier, 'EXACT');
    assert.equal(exactWild.route.id, 'r-any');

    const tmplWild = resolveMatch('PUT', '/v1/echo/ping', routes);
    assert.equal(tmplWild.tier, 'TEMPLATE');
    assert.equal(tmplWild.route.id, 'r-any-tmpl');
  });

  it('returns FALLBACK with first path-matching route when method does not match', () => {
    const res = resolveMatch('PUT', '/v1/models/demo-model-v1', routes);
    assert.equal(res.tier, 'FALLBACK');
    assert.equal(res.route.id, 'r-model-get');

    const exactFallback = resolveMatch('GET', '/v1/chat/completions', routes);
    assert.equal(exactFallback.tier, 'FALLBACK');
    assert.equal(exactFallback.route.id, 'r-chat');
  });

  it('prefers a later method+path match over an earlier path-only fallback', () => {
    const res = resolveMatch('DELETE', '/v1/models/item-9', routes);
    assert.equal(res.tier, 'TEMPLATE');
    assert.equal(res.route.id, 'r-model-del');
  });

  it('returns NONE when no route matches or routes list is empty/invalid', () => {
    assert.deepEqual(resolveMatch('GET', '/v1/missing', routes), { tier: 'NONE', route: undefined });
    assert.deepEqual(resolveMatch('GET', '/v1/models/a/b', routes), { tier: 'NONE', route: undefined });
    assert.deepEqual(resolveMatch('GET', '/v1/chat/completions', []), { tier: 'NONE', route: undefined });
    assert.deepEqual(resolveMatch('GET', '/v1/chat/completions', null), { tier: 'NONE', route: undefined });
  });

  it('applies GET and / defaults for missing method, path, or partial route entries', () => {
    const minimalRoutes = [{ id: 'r-root' }, { id: 'r-qs', path: '/status?raw=1' }];
    const rootRes = resolveMatch(undefined, undefined, minimalRoutes);
    assert.equal(rootRes.tier, 'EXACT');
    assert.equal(rootRes.route.id, 'r-root');

    const qsRes = resolveMatch('', '/status', minimalRoutes);
    assert.equal(qsRes.tier, 'EXACT');
    assert.equal(qsRes.route.id, 'r-qs');
  });
});

describe('parseResponseBody', () => {
  it('parses valid JSON objects, arrays, and primitives', () => {
    assert.deepEqual(parseResponseBody({ response_body: '{"ok":true,"count":3}' }), { ok: true, count: 3 });
    assert.deepEqual(parseResponseBody({ response_body: '[1,2,3]' }), [1, 2, 3]);
    assert.equal(parseResponseBody({ response_body: '42' }), 42);
    assert.equal(parseResponseBody({ response_body: '"hello"' }), 'hello');
  });

  it('defaults to empty object when route or response_body is missing/empty', () => {
    assert.deepEqual(parseResponseBody(null), {});
    assert.deepEqual(parseResponseBody(undefined), {});
    assert.deepEqual(parseResponseBody({}), {});
    assert.deepEqual(parseResponseBody({ response_body: '' }), {});
  });

  it('returns safe fallback marker payload when JSON is malformed', () => {
    const bad = '{not valid json';
    assert.deepEqual(parseResponseBody({ response_body: bad }), { mock: true, raw: bad });
  });
});

describe('validateCustomRoute', () => {
  it('normalizes and accepts valid routes across all supported HTTP methods', () => {
    const allowedMethods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    for (const m of allowedMethods) {
      const payload = JSON.stringify({ status: 'ok', marker: SYNTHETIC_MARKER });
      const res = validateCustomRoute({
        method: `  ${m}  `,
        path: '  /v1/demo/{id}  ',
        status: '201',
        provider: '  OpenAI  ',
        response_body: `  ${payload}  `,
        description: '  Demo route  ',
      });
      assert.equal(res.ok, true);
      assert.deepEqual(res.errors, []);
      assert.ok(res.route);
      assert.match(res.route.id, /^route-[a-z0-9]+-[a-z0-9]{0,5}$/);
      assert.equal(res.route.method, m.toUpperCase());
      assert.equal(res.route.path, '/v1/demo/{id}');
      assert.equal(res.route.provider, 'openai');
      assert.equal(res.route.response_status, 201);
      assert.equal(res.route.response_body, payload);
      assert.equal(res.route.raw_body, payload);
      assert.equal(res.route.token_estimate, estimateTokens(payload));
      assert.equal(res.route.description, 'Demo route');
    }
  });

  it('applies defaults for status, provider, response_body, and description', () => {
    const res = validateCustomRoute({ method: 'GET', path: '/v1/ping' });
    assert.equal(res.ok, true);
    assert.equal(res.route.response_status, 200);
    assert.equal(res.route.provider, 'custom');
    assert.equal(res.route.response_body, '{}');
    assert.equal(res.route.token_estimate, 1);
    assert.equal(res.route.description, 'GET /v1/ping');
  });

  it('enforces HTTP status integer boundaries 100..599', () => {
    assert.equal(validateCustomRoute({ method: 'GET', path: '/a', status: 100 }).ok, true);
    assert.equal(validateCustomRoute({ method: 'GET', path: '/a', status: 599 }).ok, true);

    for (const badStatus of [0, 99, 600, 200.5, -200, 'abc', '']) {
      const res = validateCustomRoute({ method: 'GET', path: '/a', status: badStatus });
      assert.equal(res.ok, false, `expected status ${String(badStatus)} to fail`);
      assert.ok(res.errors.some((e) => e.includes('Invalid status')));
      assert.equal('route' in res, false);
    }
  });

  it('collects all validation errors simultaneously for invalid or empty inputs', () => {
    const res = validateCustomRoute({
      method: 'TRACE',
      path: 'no-leading-slash',
      status: 700,
      response_body: '{broken',
    });
    assert.equal(res.ok, false);
    assert.equal(res.errors.length, 4);
    assert.ok(res.errors[0].includes('Unsupported method "TRACE"'));
    assert.ok(res.errors[1].includes('Path must start with "/"'));
    assert.ok(res.errors[2].includes('Invalid status "700"'));
    assert.ok(res.errors[3].includes('Response body must be valid JSON'));

    const nullRes = validateCustomRoute(null);
    assert.equal(nullRes.ok, false);
    assert.ok(nullRes.errors.some((e) => e.includes('(empty)')));
    assert.ok(nullRes.errors.some((e) => e.includes('Path must start with "/"')));
  });
});

describe('generateMswCode', () => {
  it('generates provider-aware MSW handlers with :param conversion and indented JSON', () => {
    const routes = [
      {
        provider: 'openai',
        method: 'POST',
        path: '/v1/chat/completions',
        response_status: 200,
        response_body: '{\n  "ok": true\n}',
      },
      {
        provider: 'anthropic',
        method: 'GET',
        path: '/v1/messages/{msg_id}',
        response_status: 202,
        response_body: '{"id":"m1"}',
      },
    ];
    const code = generateMswCode(routes, '3.1.0');
    assert.ok(code.startsWith('// Mock Service Worker (MSW) Handlers — Agent Mock Twin v3.1.0\n'));
    assert.ok(code.includes("import { http, HttpResponse } from 'msw';"));
    assert.ok(code.includes(`http.post('${PROVIDER_BASES.openai}/v1/chat/completions', async () => {`));
    assert.ok(code.includes('return HttpResponse.json({\n      "ok": true\n    }, { status: 200 });'));
    assert.ok(code.includes(`http.get('${PROVIDER_BASES.anthropic}/v1/messages/:msg_id', async () => {`));
    assert.ok(code.includes('return HttpResponse.json({"id":"m1"}, { status: 202 });'));
    assert.ok(code.endsWith('\n];'));
  });

  it('uses default version and handles non-array or minimal route entries', () => {
    const emptyCode = generateMswCode(null);
    assert.ok(emptyCode.includes(`v${AMT_ENGINE_VERSION}`));
    assert.ok(emptyCode.includes('export const handlers = ['));
    assert.ok(emptyCode.endsWith('];'));

    const fallbackCode = generateMswCode([{}]);
    assert.ok(fallbackCode.includes(`http.post('${PROVIDER_BASES.custom}/', async () => {`));
    assert.ok(fallbackCode.includes('return HttpResponse.json({}, { status: 200 });'));
  });
});

describe('generatePytestCode', () => {
  it('generates pytest responses fixtures with sampled paths and provider base URLs', () => {
    const routes = [
      {
        provider: 'ollama',
        method: 'post',
        path: '/api/generate',
        response_status: 200,
        response_body: '{"done":true}',
      },
      {
        provider: 'custom',
        method: 'delete',
        path: '/v1/sessions/{session_id}/artifacts/{artifact_id}',
        response_status: 204,
        response_body: '{"deleted":true}',
      },
    ];
    const code = generatePytestCode(routes, '3.2.0');
    assert.ok(code.startsWith('# pytest / responses fixtures — Agent Mock Twin v3.2.0\n'));
    assert.ok(code.includes('import pytest\nimport responses'));
    assert.ok(code.includes('@pytest.fixture\ndef mock_agent_twin():'));
    assert.ok(code.includes('responses.POST,'));
    assert.ok(code.includes(`'${PROVIDER_BASES.ollama}/api/generate',`));
    assert.ok(code.includes("body='''{\"done\":true}''',"));
    assert.ok(code.includes('responses.DELETE,'));
    assert.ok(code.includes(`'${PROVIDER_BASES.custom}/v1/sessions/42/artifacts/42',`));
    assert.ok(code.includes('status=204,'));
    assert.ok(code.includes("content_type='application/json',"));
    assert.ok(code.endsWith('\n        yield rsps'));
  });

  it('uses default version and handles non-array or minimal route entries', () => {
    const emptyCode = generatePytestCode(undefined);
    assert.ok(emptyCode.includes(`v${AMT_ENGINE_VERSION}`));
    assert.ok(emptyCode.endsWith('        yield rsps'));

    const fallbackCode = generatePytestCode([{}]);
    assert.ok(fallbackCode.includes('responses.POST,'));
    assert.ok(fallbackCode.includes(`'${PROVIDER_BASES.custom}/',`));
    assert.ok(fallbackCode.includes("body='''{}''',"));
    assert.ok(fallbackCode.includes('status=200,'));
  });
});
