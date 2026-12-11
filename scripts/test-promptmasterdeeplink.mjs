import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PROMPT_MASTER_DEEP_LINK_VERSION,
  PROMPT_MASTER_DIALECTS,
  PROMPT_MASTER_DEFAULT_DIALECT,
  PROMPT_MASTER_MAX_PROMPT,
  parsePromptMasterDeepLink,
  buildPromptMasterDeepLink,
} from '../src/utils/promptMasterDeepLink.js';

const DEMO_ORIGIN = 'https://studio.example';
const DEMO_PATH = '/tools/promptmaster-studio';

test('exported constants have expected values, bounds, and immutability', () => {
  assert.equal(PROMPT_MASTER_DEEP_LINK_VERSION, '3.1');
  assert.match(PROMPT_MASTER_DEEP_LINK_VERSION, /^\d+\.\d+$/);

  assert.deepEqual([...PROMPT_MASTER_DIALECTS], ['claude', 'openai', 'dspy', 'ollama']);
  assert.equal(Object.isFrozen(PROMPT_MASTER_DIALECTS), true);
  assert.equal(new Set(PROMPT_MASTER_DIALECTS).size, PROMPT_MASTER_DIALECTS.length);
  assert.throws(() => {
    PROMPT_MASTER_DIALECTS.push('extra');
  }, TypeError);

  assert.equal(PROMPT_MASTER_DEFAULT_DIALECT, 0);
  assert.equal(PROMPT_MASTER_DIALECTS[PROMPT_MASTER_DEFAULT_DIALECT], 'claude');

  assert.equal(PROMPT_MASTER_MAX_PROMPT, 500);
  assert.equal(Number.isInteger(PROMPT_MASTER_MAX_PROMPT) && PROMPT_MASTER_MAX_PROMPT > 0, true);
});

test('parsePromptMasterDeepLink returns fresh defaults when params are absent or empty', () => {
  const inputs = ['', '?', undefined, null, 0, false, NaN, '?tab=overview', 'mode=preview&sort=asc'];

  for (const input of inputs) {
    assert.deepEqual(parsePromptMasterDeepLink(input), {
      dialect: PROMPT_MASTER_DEFAULT_DIALECT,
      prompt: null,
    });
  }

  const first = parsePromptMasterDeepLink('');
  first.dialect = 3;
  first.prompt = 'mutated';
  assert.deepEqual(parsePromptMasterDeepLink(''), {
    dialect: PROMPT_MASTER_DEFAULT_DIALECT,
    prompt: null,
  });
});

test('parsePromptMasterDeepLink resolves all valid dialects case-insensitively with or without leading ?', () => {
  PROMPT_MASTER_DIALECTS.forEach((name, index) => {
    assert.deepEqual(parsePromptMasterDeepLink(`?dialect=${name}`), {
      dialect: index,
      prompt: null,
    });
    assert.deepEqual(parsePromptMasterDeepLink(`dialect=${name.toUpperCase()}`), {
      dialect: index,
      prompt: null,
    });
  });

  assert.deepEqual(parsePromptMasterDeepLink('?dialect=OpEnAi'), { dialect: 1, prompt: null });
  assert.deepEqual(parsePromptMasterDeepLink('?dialect=DsPy'), { dialect: 2, prompt: null });
  assert.deepEqual(parsePromptMasterDeepLink('?dialect=OlLaMa'), { dialect: 3, prompt: null });
});

test('parsePromptMasterDeepLink falls back to default dialect for unknown, numeric, padded, or prototype names', () => {
  const invalidDialects = [
    '',
    'unknown',
    '1',
    '2',
    ' openai ',
    '__proto__',
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
  ];

  for (const raw of invalidDialects) {
    assert.deepEqual(
      parsePromptMasterDeepLink(`?dialect=${encodeURIComponent(raw)}`),
      { dialect: PROMPT_MASTER_DEFAULT_DIALECT, prompt: null },
      `expected fallback dialect for "${raw}"`,
    );
  }
});

test('parsePromptMasterDeepLink distinguishes absent vs empty prompt and enforces max length', () => {
  assert.deepEqual(parsePromptMasterDeepLink('?dialect=dspy'), { dialect: 2, prompt: null });
  assert.deepEqual(parsePromptMasterDeepLink('?prompt='), { dialect: 0, prompt: '' });
  assert.deepEqual(parsePromptMasterDeepLink('?prompt'), { dialect: 0, prompt: '' });

  const exactLimit = 'a'.repeat(PROMPT_MASTER_MAX_PROMPT);
  const underLimit = 'b'.repeat(PROMPT_MASTER_MAX_PROMPT - 1);
  const overLimit = `${'c'.repeat(PROMPT_MASTER_MAX_PROMPT)}EXTRA_TAIL`;

  assert.equal(parsePromptMasterDeepLink(`?prompt=${underLimit}`).prompt, underLimit);
  assert.equal(parsePromptMasterDeepLink(`?prompt=${exactLimit}`).prompt, exactLimit);
  assert.equal(parsePromptMasterDeepLink(`?prompt=${exactLimit}`).prompt.length, PROMPT_MASTER_MAX_PROMPT);

  const truncated = parsePromptMasterDeepLink(`?prompt=${overLimit}`);
  assert.equal(truncated.prompt.length, PROMPT_MASTER_MAX_PROMPT);
  assert.equal(truncated.prompt, 'c'.repeat(PROMPT_MASTER_MAX_PROMPT));
});

test('parsePromptMasterDeepLink decodes special characters, ignores extra params, and takes first repeated key', () => {
  const syntheticTag = ['demo', 'tag', '01'].join('_');
  const richPrompt = `Line 1 & 2 = 100%? + #${syntheticTag}\nSecond line — café`;
  const encoded = encodeURIComponent(richPrompt);

  assert.deepEqual(
    parsePromptMasterDeepLink(`?view=compact&dialect=ollama&prompt=${encoded}&ref=panel`),
    { dialect: 3, prompt: richPrompt },
  );

  // URLSearchParams.get() returns the first occurrence of repeated keys
  assert.deepEqual(
    parsePromptMasterDeepLink('?dialect=openai&dialect=ollama&prompt=first&prompt=second'),
    { dialect: 1, prompt: 'first' },
  );
  assert.deepEqual(
    parsePromptMasterDeepLink('?dialect=invalid&dialect=ollama&prompt=ok'),
    { dialect: PROMPT_MASTER_DEFAULT_DIALECT, prompt: 'ok' },
  );
});

test('parsePromptMasterDeepLink handles coercible objects and throwing inputs safely', () => {
  const coercible = {
    toString() {
      return '?dialect=dspy&prompt=coerced';
    },
  };
  assert.deepEqual(parsePromptMasterDeepLink(coercible), { dialect: 2, prompt: 'coerced' });

  const throwingInput = {
    toString() {
      throw new Error('cannot coerce');
    },
  };
  assert.deepEqual(parsePromptMasterDeepLink(throwingInput), {
    dialect: PROMPT_MASTER_DEFAULT_DIALECT,
    prompt: null,
  });

  assert.deepEqual(parsePromptMasterDeepLink(Object.create(null)), {
    dialect: PROMPT_MASTER_DEFAULT_DIALECT,
    prompt: null,
  });

  assert.deepEqual(parsePromptMasterDeepLink(Symbol('search')), {
    dialect: PROMPT_MASTER_DEFAULT_DIALECT,
    prompt: null,
  });
});

test('buildPromptMasterDeepLink omits query string for defaults, empty prompts, and invalid dialects', () => {
  const baseUrl = `${DEMO_ORIGIN}${DEMO_PATH}`;

  assert.equal(buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH), baseUrl);
  assert.equal(buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, {}), baseUrl);
  assert.equal(buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: 0 }), baseUrl);
  assert.equal(buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: 0, prompt: '' }), baseUrl);
  assert.equal(buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: null }), baseUrl);
  assert.equal(buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: undefined }), baseUrl);

  const invalidDialects = [
    -1,
    -100,
    PROMPT_MASTER_DIALECTS.length,
    99,
    1.5,
    0.25,
    NaN,
    Infinity,
    -Infinity,
    'openai',
    'dspy',
    '',
    null,
    undefined,
    false,
    {},
    [],
  ];

  for (const dialect of invalidDialects) {
    assert.equal(
      buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect }),
      baseUrl,
      `expected omitted query for invalid dialect ${String(dialect)}`,
    );
  }
});

test('buildPromptMasterDeepLink serializes valid non-default dialects, numeric strings, and prompts in canonical order', () => {
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: 1 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?dialect=openai`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: 2 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?dialect=dspy`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: 3 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?dialect=ollama`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: '2', prompt: 'hello' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?dialect=dspy&prompt=hello`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect: 0, prompt: 'only prompt' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?prompt=only+prompt`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      dialect: 3,
      prompt: 'summarize',
      ignoredOption: 'noop',
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}?dialect=ollama&prompt=summarize`,
  );
});

test('buildPromptMasterDeepLink truncates long prompts and coerces non-nullish prompt values', () => {
  const exact = 'x'.repeat(PROMPT_MASTER_MAX_PROMPT);
  const over = `${exact}TRAILING_IGNORED`;

  const builtExact = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: exact });
  const builtOver = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: over });
  assert.equal(builtOver, builtExact);
  assert.equal(new URL(builtOver).searchParams.get('prompt'), exact);

  // Non-nullish falsy values (0, false) coerce to non-empty strings and are preserved
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: 0 }),
    `${DEMO_ORIGIN}${DEMO_PATH}?prompt=0`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: false }),
    `${DEMO_ORIGIN}${DEMO_PATH}?prompt=false`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { prompt: '   ' }),
    `${DEMO_ORIGIN}${DEMO_PATH}?prompt=+++`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, {
      prompt: { toString: () => 'from-object' },
    }),
    `${DEMO_ORIGIN}${DEMO_PATH}?prompt=from-object`,
  );
});

test('buildPromptMasterDeepLink handles empty or missing origin and pathname safely', () => {
  assert.equal(
    buildPromptMasterDeepLink('', DEMO_PATH, { dialect: 1 }),
    `${DEMO_PATH}?dialect=openai`,
  );
  assert.equal(
    buildPromptMasterDeepLink(DEMO_ORIGIN, '', { prompt: 'draft' }),
    `${DEMO_ORIGIN}?prompt=draft`,
  );
  assert.equal(
    buildPromptMasterDeepLink(null, undefined, { dialect: 2, prompt: 'ok' }),
    '?dialect=dspy&prompt=ok',
  );
  assert.equal(buildPromptMasterDeepLink(undefined, undefined, {}), '');
});

test('buildPromptMasterDeepLink and parsePromptMasterDeepLink round-trip deterministically', () => {
  const syntheticRef = ['demo', 'ref', '42'].join('_');
  const prompts = [
    'Draft a concise engineering specification.',
    `Check params: a=1&b=2? #${syntheticRef}\nLine 2 / café`,
    'p'.repeat(PROMPT_MASTER_MAX_PROMPT),
  ];

  for (let dialect = 0; dialect < PROMPT_MASTER_DIALECTS.length; dialect += 1) {
    // Dialect without prompt
    const urlNoPrompt = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect });
    assert.equal(
      urlNoPrompt,
      buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect }),
    );
    assert.deepEqual(parsePromptMasterDeepLink(new URL(urlNoPrompt).search), {
      dialect,
      prompt: null,
    });

    // Dialect with prompt
    for (const prompt of prompts) {
      const urlA = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect, prompt });
      const urlB = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, { dialect, prompt });
      assert.equal(urlA, urlB);
      assert.deepEqual(parsePromptMasterDeepLink(new URL(urlA).search), {
        dialect,
        prompt,
      });
    }
  }

  // Document empty-prompt asymmetry: build omits empty prompt, so parsing yields null
  const builtEmptyPrompt = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, {
    dialect: 1,
    prompt: '',
  });
  assert.equal(builtEmptyPrompt, `${DEMO_ORIGIN}${DEMO_PATH}?dialect=openai`);
  assert.deepEqual(parsePromptMasterDeepLink(new URL(builtEmptyPrompt).search), {
    dialect: 1,
    prompt: null,
  });

  // Document over-limit truncation round-trip
  const longPrompt = `${'q'.repeat(PROMPT_MASTER_MAX_PROMPT)}OVERFLOW`;
  const builtLong = buildPromptMasterDeepLink(DEMO_ORIGIN, DEMO_PATH, {
    dialect: 3,
    prompt: longPrompt,
  });
  assert.deepEqual(parsePromptMasterDeepLink(new URL(builtLong).search), {
    dialect: 3,
    prompt: 'q'.repeat(PROMPT_MASTER_MAX_PROMPT),
  });
});
