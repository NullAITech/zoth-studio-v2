import test from 'node:test';
import assert from 'node:assert/strict';

import * as schemaDeepLink from '../src/utils/schemaIllustratorDeepLink.js';
import {
  SCHEMA_DEEP_LINK_VERSION,
  SCHEMA_SAMPLES,
  SCHEMA_LANGS,
  SCHEMA_DEFAULT_SAMPLE,
  SCHEMA_DEFAULT_LANG,
  parseSchemaDeepLink,
  buildSchemaDeepLink,
} from '../src/utils/schemaIllustratorDeepLink.js';

const DEMO_ORIGIN = 'https://example.test';
const DEMO_ROUTE = '/tools/schema-illustrator-studio';

test('exported surface and frozen constants match contract', () => {
  assert.deepEqual(Object.keys(schemaDeepLink).sort(), [
    'SCHEMA_DEEP_LINK_VERSION',
    'SCHEMA_DEFAULT_LANG',
    'SCHEMA_DEFAULT_SAMPLE',
    'SCHEMA_LANGS',
    'SCHEMA_SAMPLES',
    'buildSchemaDeepLink',
    'parseSchemaDeepLink',
  ]);

  assert.equal(SCHEMA_DEEP_LINK_VERSION, '1.0.1');

  assert.deepEqual([...SCHEMA_SAMPLES], ['ecommerce', 'auth', 'social']);
  assert.equal(Object.isFrozen(SCHEMA_SAMPLES), true);
  assert.throws(() => {
    SCHEMA_SAMPLES.push('analytics');
  }, TypeError);
  assert.throws(() => {
    SCHEMA_SAMPLES[0] = 'mutated';
  }, TypeError);

  assert.deepEqual(
    [...SCHEMA_LANGS],
    ['typescript', 'pydantic', 'prisma', 'sql', 'graphql', 'mermaid'],
  );
  assert.equal(Object.isFrozen(SCHEMA_LANGS), true);
  assert.throws(() => {
    SCHEMA_LANGS.push('rust');
  }, TypeError);
  assert.throws(() => {
    SCHEMA_LANGS[0] = 'mutated';
  }, TypeError);

  assert.equal(SCHEMA_DEFAULT_SAMPLE, 'ecommerce');
  assert.equal(SCHEMA_SAMPLES.includes(SCHEMA_DEFAULT_SAMPLE), true);
  assert.equal(SCHEMA_DEFAULT_LANG, 'typescript');
  assert.equal(SCHEMA_LANGS.includes(SCHEMA_DEFAULT_LANG), true);
});

test('parseSchemaDeepLink returns safe defaults for empty, nullish, invalid, and throwing inputs', () => {
  const expectedDefault = {
    sample: SCHEMA_DEFAULT_SAMPLE,
    lang: SCHEMA_DEFAULT_LANG,
  };

  for (const input of [
    '',
    '?',
    null,
    undefined,
    0,
    false,
    Number.NaN,
    {},
    '?sample=&lang=',
    '?sample=unknown&lang=cobol',
    '?sample=%20auth&lang=sql%20',
    '?sample=auth%0A&lang=%09prisma',
    '?SAMPLE=auth&LANG=graphql',
    '?sample=__proto__&lang=constructor',
    '?sample=toString&lang=valueOf',
    Object.create(null),
    Symbol('search'),
    {
      toString() {
        throw new Error('forced conversion failure');
      },
    },
  ]) {
    assert.deepEqual(parseSchemaDeepLink(input), expectedDefault);
  }

  // Returns a fresh object per call so caller mutations cannot leak state.
  const first = parseSchemaDeepLink('');
  first.sample = 'mutated';
  first.lang = 'mutated';
  assert.deepEqual(parseSchemaDeepLink(''), expectedDefault);
});

test('parseSchemaDeepLink validates all samples and languages case-insensitively', () => {
  for (const sample of SCHEMA_SAMPLES) {
    assert.deepEqual(parseSchemaDeepLink(`?sample=${sample}`), {
      sample,
      lang: SCHEMA_DEFAULT_LANG,
    });
    assert.deepEqual(parseSchemaDeepLink(`?sample=${sample.toUpperCase()}`), {
      sample,
      lang: SCHEMA_DEFAULT_LANG,
    });
  }

  for (const lang of SCHEMA_LANGS) {
    assert.deepEqual(parseSchemaDeepLink(`?lang=${lang}`), {
      sample: SCHEMA_DEFAULT_SAMPLE,
      lang,
    });
    assert.deepEqual(parseSchemaDeepLink(`?lang=${lang.toUpperCase()}`), {
      sample: SCHEMA_DEFAULT_SAMPLE,
      lang,
    });
  }

  assert.deepEqual(parseSchemaDeepLink('?sample=AuTh&lang=GrApHqL'), {
    sample: 'auth',
    lang: 'graphql',
  });
});

test('parseSchemaDeepLink handles query edge cases cleanly', () => {
  // Leading "?" is optional for URLSearchParams.
  assert.deepEqual(parseSchemaDeepLink('sample=social&lang=pydantic'), {
    sample: 'social',
    lang: 'pydantic',
  });

  // Partial validity: valid field is preserved while invalid field falls back to default.
  assert.deepEqual(parseSchemaDeepLink('?sample=auth&lang=invalid'), {
    sample: 'auth',
    lang: SCHEMA_DEFAULT_LANG,
  });
  assert.deepEqual(parseSchemaDeepLink('?sample=invalid&lang=mermaid'), {
    sample: SCHEMA_DEFAULT_SAMPLE,
    lang: 'mermaid',
  });

  // Unrelated parameters are ignored; duplicate keys use first occurrence.
  assert.deepEqual(
    parseSchemaDeepLink('?view=full&sample=auth&sample=social&lang=sql&lang=prisma&extra=1'),
    { sample: 'auth', lang: 'sql' },
  );
  assert.deepEqual(
    parseSchemaDeepLink('?sample=invalid&sample=auth&lang=invalid&lang=sql'),
    { sample: SCHEMA_DEFAULT_SAMPLE, lang: SCHEMA_DEFAULT_LANG },
  );

  // Percent-encoded valid values decode properly before allowlist lookup.
  assert.deepEqual(parseSchemaDeepLink('?sample=%61uth&lang=%70risma'), {
    sample: 'auth',
    lang: 'prisma',
  });

  // Raw hash fragment attached to last value invalidates only that value.
  assert.deepEqual(parseSchemaDeepLink('?sample=social&lang=sql#preview'), {
    sample: 'social',
    lang: SCHEMA_DEFAULT_LANG,
  });

  // Custom stringifiable input object works when toString() succeeds.
  assert.deepEqual(
    parseSchemaDeepLink({ toString: () => '?sample=auth&lang=mermaid' }),
    { sample: 'auth', lang: 'mermaid' },
  );
});

test('buildSchemaDeepLink omits defaults and invalid options, emits canonical query params', () => {
  const base = `${DEMO_ORIGIN}${DEMO_ROUTE}`;

  // Omitted, empty, default, or invalid options produce bare base URL.
  assert.equal(buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE), base);
  assert.equal(buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, undefined), base);
  assert.equal(buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {}), base);
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: SCHEMA_DEFAULT_SAMPLE,
      lang: SCHEMA_DEFAULT_LANG,
    }),
    base,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: SCHEMA_DEFAULT_SAMPLE.toUpperCase(),
      lang: SCHEMA_DEFAULT_LANG.toUpperCase(),
    }),
    base,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: 'unknown',
      lang: 'unknown',
    }),
    base,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: ' auth ',
      lang: ' sql ',
    }),
    base,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: '__proto__',
      lang: 'constructor',
    }),
    base,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: null,
      lang: undefined,
    }),
    base,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: 42,
      lang: false,
    }),
    base,
  );

  // Single non-default params emit only that parameter.
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { sample: 'AUTH' }),
    `${base}?sample=auth`,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: 'SOCIAL',
      lang: SCHEMA_DEFAULT_LANG,
    }),
    `${base}?sample=social`,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, { lang: 'GraphQL' }),
    `${base}?lang=graphql`,
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: SCHEMA_DEFAULT_SAMPLE,
      lang: 'PRISMA',
    }),
    `${base}?lang=prisma`,
  );

  // Both non-default params emit in canonical sample-then-lang order; extra keys are ignored.
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      lang: 'Mermaid',
      sample: 'Social',
      theme: 'dark',
    }),
    `${base}?sample=social&lang=mermaid`,
  );

  // Stringifiable option values are coerced and normalized.
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, {
      sample: { toString: () => 'AUTH' },
      lang: { toString: () => 'Pydantic' },
    }),
    `${base}?sample=auth&lang=pydantic`,
  );

  // Nullish origin/pathname coerce cleanly to empty strings.
  assert.equal(buildSchemaDeepLink(null, undefined), '');
  assert.equal(buildSchemaDeepLink('', '', { sample: 'auth' }), '?sample=auth');
  assert.equal(
    buildSchemaDeepLink('', '/tmp/demo/schema', { lang: 'sql' }),
    '/tmp/demo/schema?lang=sql',
  );
  assert.equal(
    buildSchemaDeepLink(DEMO_ORIGIN, null, { lang: 'prisma' }),
    `${DEMO_ORIGIN}?lang=prisma`,
  );

  // Passing null for opts violates destructuring/property lookup and throws TypeError.
  assert.throws(() => {
    buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, null);
  }, TypeError);
});

test('buildSchemaDeepLink and parseSchemaDeepLink round-trip deterministically across all combinations', () => {
  for (const sample of SCHEMA_SAMPLES) {
    for (const lang of SCHEMA_LANGS) {
      const opts = Object.freeze({ sample, lang });
      const firstUrl = buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, opts);
      const secondUrl = buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, opts);
      assert.equal(firstUrl, secondUrl);

      const parsedUrl = new URL(firstUrl);
      assert.equal(parsedUrl.origin, DEMO_ORIGIN);
      assert.equal(parsedUrl.pathname, DEMO_ROUTE);

      if (sample === SCHEMA_DEFAULT_SAMPLE) {
        assert.equal(parsedUrl.searchParams.has('sample'), false);
      } else {
        assert.equal(parsedUrl.searchParams.get('sample'), sample);
      }

      if (lang === SCHEMA_DEFAULT_LANG) {
        assert.equal(parsedUrl.searchParams.has('lang'), false);
      } else {
        assert.equal(parsedUrl.searchParams.get('lang'), lang);
      }

      const roundTripped = parseSchemaDeepLink(parsedUrl.search);
      assert.deepEqual(roundTripped, { sample, lang });
      assert.equal(buildSchemaDeepLink(DEMO_ORIGIN, DEMO_ROUTE, roundTripped), firstUrl);
    }
  }
});
