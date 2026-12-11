import test from 'node:test';
import assert from 'node:assert/strict';
import { register, registerHooks } from 'node:module';

const REACT_HOOK_BRIDGE = Symbol.for('zoth.sovereignRuntime.reactHookBridge');
const VIRTUAL_REACT_URL = 'virtual:sovereign-runtime-react-stub';

const VIRTUAL_REACT_SOURCE = [
  `const BRIDGE = Symbol.for('zoth.sovereignRuntime.reactHookBridge');`,
  `export function useState(initial) {`,
  `  const bridge = globalThis[BRIDGE];`,
  `  if (!bridge) throw new TypeError('useState called outside active hook harness');`,
  `  return bridge.useState(initial);`,
  `}`,
  `export function useEffect(effect, deps) {`,
  `  const bridge = globalThis[BRIDGE];`,
  `  if (!bridge) throw new TypeError('useEffect called outside active hook harness');`,
  `  return bridge.useEffect(effect, deps);`,
  `}`,
].join('\n');

if (typeof registerHooks === 'function') {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'react') {
        return { url: VIRTUAL_REACT_URL, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === VIRTUAL_REACT_URL) {
        return { format: 'module', shortCircuit: true, source: VIRTUAL_REACT_SOURCE };
      }
      return nextLoad(url, context);
    },
  });
} else if (typeof register === 'function') {
  const loaderSource = [
    `const TARGET = ${JSON.stringify(VIRTUAL_REACT_URL)};`,
    `const STUB = ${JSON.stringify(VIRTUAL_REACT_SOURCE)};`,
    `export async function resolve(specifier, context, nextResolve) {`,
    `  if (specifier === 'react') return { url: TARGET, shortCircuit: true };`,
    `  return nextResolve(specifier, context);`,
    `}`,
    `export async function load(url, context, nextLoad) {`,
    `  if (url === TARGET) return { format: 'module', shortCircuit: true, source: STUB };`,
    `  return nextLoad(url, context);`,
    `}`,
  ].join('\n');
  register(`data:text/javascript;base64,${Buffer.from(loaderSource).toString('base64')}`);
}

const MODULE_URL_BASE = new URL('../src/utils/sovereignRuntime.js', import.meta.url);
const sovereignRuntime = await import(MODULE_URL_BASE.href);
const {
  canExecuteToolOnClient,
  detectWebGPU,
  detectZothOSLoopback,
  installSovereignLoopbackGuard,
  isLocalRuntime,
  resolveLocalOrFallbackUrl,
  useSovereignRuntime,
} = sovereignRuntime;

const LOOPBACK_IPV4 = ['127', '0', '0', '1'].join('.');
const UNSPECIFIED_IPV4 = ['0', '0', '0', '0'].join('.');
const DEFAULT_FALLBACK_URL = 'https://github.com/NullAITech/zoth-studio-v2';

let isolationCounter = 0;

/** Load a fresh isolated ESM instance of sovereignRuntime.js for module-singleton state tests. */
async function importFreshRuntime(tag) {
  isolationCounter += 1;
  const url = `${MODULE_URL_BASE.href}?isolated=${encodeURIComponent(tag)}_${isolationCounter}`;
  return import(url);
}

/** Temporarily override globalThis.window, document, and/or navigator with guaranteed cleanup. */
async function withBrowserEnv(overrides, fn) {
  const keys = ['window', 'document', 'navigator'];
  const saved = new Map();

  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value = overrides[key];
    if (value === undefined) {
      delete globalThis[key];
    } else {
      Object.defineProperty(globalThis, key, {
        value,
        configurable: true,
        writable: true,
        enumerable: true,
      });
    }
  }

  try {
    return await fn();
  } finally {
    for (const [key, descriptor] of saved.entries()) {
      if (descriptor === undefined) {
        delete globalThis[key];
      } else {
        Object.defineProperty(globalThis, key, descriptor);
      }
    }
  }
}

function makeWindow({ hostname = 'localhost', protocol = 'http:', search = '', fetchImpl } = {}) {
  const win = {
    location: { hostname, protocol, search },
  };
  if (fetchImpl !== undefined) {
    win.fetch = fetchImpl;
  }
  return win;
}

/** Minimal deterministic React hook driver for useSovereignRuntime() tests. */
async function mountRuntimeHook(hookFn) {
  const states = [];
  const effects = [];

  function render() {
    let cursor = 0;
    effects.length = 0;
    globalThis[REACT_HOOK_BRIDGE] = {
      useState(initial) {
        const idx = cursor++;
        if (idx >= states.length) {
          states[idx] = typeof initial === 'function' ? initial() : initial;
        }
        const setState = (next) => {
          states[idx] = typeof next === 'function' ? next(states[idx]) : next;
        };
        return [states[idx], setState];
      },
      useEffect(effect, deps) {
        effects.push({ effect, deps });
      },
    };
    try {
      return hookFn();
    } finally {
      delete globalThis[REACT_HOOK_BRIDGE];
    }
  }

  const initialResult = render();
  const capturedEffects = [...effects];
  for (const { effect } of capturedEffects) {
    effect();
  }
  // Flush microtasks queued by detectWebGPU().then(...)
  await new Promise((resolve) => setImmediate(resolve));
  const settledResult = render();
  return { initialResult, settledResult, capturedEffects };
}

test('exported surface exposes exact public API', () => {
  assert.deepEqual(Object.keys(sovereignRuntime).sort(), [
    'canExecuteToolOnClient',
    'detectWebGPU',
    'detectZothOSLoopback',
    'installSovereignLoopbackGuard',
    'isLocalRuntime',
    'resolveLocalOrFallbackUrl',
    'useSovereignRuntime',
  ]);

  assert.equal(typeof isLocalRuntime, 'function');
  assert.equal(typeof resolveLocalOrFallbackUrl, 'function');
  assert.equal(typeof installSovereignLoopbackGuard, 'function');
  assert.equal(typeof detectWebGPU, 'function');
  assert.equal(typeof detectZothOSLoopback, 'function');
  assert.equal(typeof canExecuteToolOnClient, 'function');
  assert.equal(typeof useSovereignRuntime, 'function');
  assert.equal(useSovereignRuntime.length, 0);
});

test('isLocalRuntime handles SSR, local origins, public hosts, and edge cases', async () => {
  // SSR (no window) must be non-local.
  await withBrowserEnv({ window: undefined }, () => {
    assert.equal(isLocalRuntime(), false);
  });

  // Missing or empty location fields default to non-local.
  await withBrowserEnv({ window: { location: {} } }, () => {
    assert.equal(isLocalRuntime(), false);
  });

  // Loopback, local development TLDs, mixed case, and file: protocol are LOCAL.
  const localCases = [
    { hostname: 'localhost' },
    { hostname: 'LOCALHOST' },
    { hostname: LOOPBACK_IPV4 },
    { hostname: UNSPECIFIED_IPV4 },
    { hostname: '::1' },
    { hostname: 'workstation.local' },
    { hostname: 'NODE.LOCAL' },
    { hostname: 'sandbox.test' },
    { hostname: 'SUITE.TEST' },
    { hostname: '', protocol: 'file:' },
    { hostname: 'demo-box', protocol: 'file:' },
  ];

  for (const loc of localCases) {
    await withBrowserEnv({ window: makeWindow(loc) }, () => {
      assert.equal(isLocalRuntime(), true, `expected local for ${JSON.stringify(loc)}`);
    });
  }

  // Public deployment domains and arbitrary remote hosts are NEVER local.
  const remoteCases = [
    { hostname: 'nullai.tech' },
    { hostname: 'zoth.nullai.tech' },
    { hostname: 'ZOTH.NULLAI.TECH' },
    { hostname: 'studio.netlify.app' },
    { hostname: 'APP.NETLIFY.APP' },
    { hostname: 'demo.github.io' },
    { hostname: 'ORG.GITHUB.IO' },
    { hostname: 'example.com' },
    { hostname: 'localhost.example.com' },
    { hostname: 'my-localhost' },
    // Denylisted domains remain remote even with .local/.test suffix or file: protocol.
    { hostname: 'nullai.tech.local' },
    { hostname: 'netlify.app.test' },
    { hostname: 'zoth.nullai.tech', protocol: 'file:' },
  ];

  for (const loc of remoteCases) {
    await withBrowserEnv({ window: makeWindow(loc) }, () => {
      assert.equal(isLocalRuntime(), false, `expected remote for ${JSON.stringify(loc)}`);
    });
  }
});

test('isLocalRuntime honors query parameter overrides and remote-over-local precedence', async () => {
  const demoParam = ['demo', 'tok', '01'].join('_');

  // Remote overrides force false even on localhost or file: origins.
  for (const search of [
    '?mock_remote=true',
    '?remote=1',
    `?ref=${demoParam}&mock_remote=true&tab=overview`,
    `?tab=1&remote=1&ref=${demoParam}`,
  ]) {
    await withBrowserEnv({ window: makeWindow({ hostname: 'localhost', search }) }, () => {
      assert.equal(isLocalRuntime(), false, `expected remote override for ${search}`);
    });
    await withBrowserEnv({ window: makeWindow({ hostname: '', protocol: 'file:', search }) }, () => {
      assert.equal(isLocalRuntime(), false, `expected remote override on file: for ${search}`);
    });
  }

  // Local overrides force true even on denylisted public domains.
  for (const search of [
    '?mock_local=true',
    '?local=1',
    `?ref=${demoParam}&mock_local=true`,
    `?local=1&ref=${demoParam}`,
  ]) {
    await withBrowserEnv({ window: makeWindow({ hostname: 'zoth.nullai.tech', search }) }, () => {
      assert.equal(isLocalRuntime(), true, `expected local override for ${search}`);
    });
  }

  // When both remote and local overrides appear, remote takes precedence.
  await withBrowserEnv(
    { window: makeWindow({ hostname: 'localhost', search: '?mock_local=true&mock_remote=true' }) },
    () => {
      assert.equal(isLocalRuntime(), false);
    },
  );
  await withBrowserEnv(
    { window: makeWindow({ hostname: 'zoth.nullai.tech', search: '?local=1&remote=1' }) },
    () => {
      assert.equal(isLocalRuntime(), false);
    },
  );
});

test('resolveLocalOrFallbackUrl selects local or fallback URL deterministically', async () => {
  const localUrl = `http://${LOOPBACK_IPV4}:8094/api/health`;
  const customFallback = 'https://example.test/tools/demo';

  // SSR resolves to fallback (custom or default).
  await withBrowserEnv({ window: undefined }, () => {
    assert.equal(resolveLocalOrFallbackUrl(localUrl, customFallback), customFallback);
    assert.equal(resolveLocalOrFallbackUrl(localUrl), DEFAULT_FALLBACK_URL);
    assert.equal(resolveLocalOrFallbackUrl(localUrl, undefined), DEFAULT_FALLBACK_URL);
    assert.equal(resolveLocalOrFallbackUrl(localUrl, ''), '');
    assert.equal(resolveLocalOrFallbackUrl(localUrl, null), null);
  });

  // Local runtime returns localUrl verbatim.
  await withBrowserEnv({ window: makeWindow({ hostname: LOOPBACK_IPV4 }) }, () => {
    assert.equal(resolveLocalOrFallbackUrl(localUrl, customFallback), localUrl);
    assert.equal(resolveLocalOrFallbackUrl('/tmp/demo/local', customFallback), '/tmp/demo/local');
  });

  // Remote runtime returns fallbackUrl (or default).
  await withBrowserEnv({ window: makeWindow({ hostname: 'zoth.nullai.tech' }) }, () => {
    assert.equal(resolveLocalOrFallbackUrl(localUrl, customFallback), customFallback);
    assert.equal(resolveLocalOrFallbackUrl(localUrl), DEFAULT_FALLBACK_URL);
  });

  // Query override switches selection dynamically.
  await withBrowserEnv(
    { window: makeWindow({ hostname: 'localhost', search: '?mock_remote=true' }) },
    () => {
      assert.equal(resolveLocalOrFallbackUrl(localUrl, customFallback), customFallback);
    },
  );
  await withBrowserEnv(
    { window: makeWindow({ hostname: 'zoth.nullai.tech', search: '?mock_local=true' }) },
    () => {
      assert.equal(resolveLocalOrFallbackUrl(localUrl, customFallback), localUrl);
    },
  );
});

test('detectZothOSLoopback returns a Promise matching isLocalRuntime across origins', async () => {
  await withBrowserEnv({ window: undefined }, async () => {
    const promise = detectZothOSLoopback();
    assert.ok(promise instanceof Promise);
    assert.equal(await promise, false);
  });

  await withBrowserEnv({ window: makeWindow({ hostname: 'localhost' }) }, async () => {
    assert.equal(await detectZothOSLoopback(), true);
  });

  await withBrowserEnv({ window: makeWindow({ hostname: 'zoth.nullai.tech' }) }, async () => {
    assert.equal(await detectZothOSLoopback(), false);
  });

  await withBrowserEnv(
    { window: makeWindow({ hostname: 'zoth.nullai.tech', search: '?local=1' }) },
    async () => {
      assert.equal(await detectZothOSLoopback(), true);
    },
  );
});

test('canExecuteToolOnClient covers nullish tool, local node, WebGPU, and standard remote modes', () => {
  // Falsy tool inputs always return the minimal in-browser god-mode fallback.
  for (const falsyTool of [null, undefined, '', 0, false]) {
    const res = canExecuteToolOnClient(falsyTool, true, true);
    assert.deepEqual(res, {
      canExecute: true,
      mode: 'in_browser_godmode',
      label: 'Launch Tool ⚡',
      description: 'Interactive Sovereign Workstation',
    });
  }

  // Truthy tool on local runtime always returns local_node regardless of hasWebGPU.
  const frozenTool = Object.freeze({ id: 'demo-tool', path: '/home/demo/bin/tool' });
  for (const hasWebGPU of [true, false]) {
    const res = canExecuteToolOnClient(frozenTool, true, hasWebGPU);
    assert.deepEqual(res, {
      canExecute: true,
      mode: 'local_node',
      badge: 'ZOTHOS INSTALLED + WEBGPU',
      label: 'Launch Tool ⚡',
      color: '#10B981',
      description:
        'Installed in ZothOS (/usr/local/bin) + interactive 60fps in-browser God-Mode Workstation.',
      isLocal: true,
    });
  }

  // Remote runtime with WebGPU.
  const remoteGpu = canExecuteToolOnClient(frozenTool, false, true);
  assert.deepEqual(remoteGpu, {
    canExecute: true,
    mode: 'in_browser_webgpu',
    badge: '100% FREE · IN-BROWSER + CLI',
    label: 'Launch Tool ⚡',
    color: '#10B981',
    description: '100% free & unlocked interactive in-browser God-Mode Workstation + ZothOS CLI.',
    isLocal: false,
  });

  // Remote runtime without WebGPU.
  const remoteStd = canExecuteToolOnClient(frozenTool, false, false);
  assert.deepEqual(remoteStd, {
    canExecute: true,
    mode: 'in_browser_godmode',
    badge: '100% FREE · IN-BROWSER + CLI',
    label: 'Launch Tool ⚡',
    color: '#10B981',
    description: '100% free & unlocked interactive in-browser God-Mode Workstation + ZothOS CLI.',
    isLocal: false,
  });

  // Returned objects are fresh per invocation so caller mutation cannot leak.
  remoteStd.mode = 'mutated';
  assert.equal(canExecuteToolOnClient(frozenTool, false, false).mode, 'in_browser_godmode');
});

test('detectWebGPU handles missing window/API, named/unnamed adapters, null adapter, errors, and memoization', async () => {
  // 1. SSR (window undefined) -> missing API, not memoized.
  {
    const mod = await importFreshRuntime('gpu_ssr');
    await withBrowserEnv({ window: undefined, navigator: undefined }, async () => {
      assert.deepEqual(await mod.detectWebGPU(), {
        supported: false,
        adapterName: 'None (WebGPU API Missing)',
        reason: 'navigator.gpu not available in this browser environment.',
      });
    });
  }

  // 2. Window exists but navigator.gpu missing -> missing API, does not poison later detection.
  {
    const mod = await importFreshRuntime('gpu_missing_then_present');
    await withBrowserEnv({ window: makeWindow(), navigator: {} }, async () => {
      assert.deepEqual(await mod.detectWebGPU(), {
        supported: false,
        adapterName: 'None (WebGPU API Missing)',
        reason: 'navigator.gpu not available in this browser environment.',
      });
    });

    const adapter = { name: 'Demo Tensor GPU' };
    let calls = 0;
    await withBrowserEnv(
      {
        window: makeWindow(),
        navigator: {
          gpu: {
            async requestAdapter() {
              calls += 1;
              return adapter;
            },
          },
        },
      },
      async () => {
        const [first, second] = await Promise.all([mod.detectWebGPU(), mod.detectWebGPU()]);
        const third = await mod.detectWebGPU();
        assert.equal(calls, 1, 'requestAdapter should be memoized after first call');
        assert.deepEqual(first, {
          supported: true,
          adapterName: 'Demo Tensor GPU',
          adapter,
        });
        assert.equal(second, first);
        assert.equal(third, first);
      },
    );
  }

  // 3. Adapter without name falls back to default descriptive label.
  {
    const mod = await importFreshRuntime('gpu_unnamed_adapter');
    const adapter = { features: ['demo'] };
    await withBrowserEnv(
      {
        window: makeWindow(),
        navigator: {
          gpu: {
            async requestAdapter() {
              return adapter;
            },
          },
        },
      },
      async () => {
        assert.deepEqual(await mod.detectWebGPU(), {
          supported: true,
          adapterName: 'Hardware Accelerated WebGPU Tensor Core',
          adapter,
        });
      },
    );
  }

  // 4. requestAdapter resolves to null -> no adapter found.
  {
    const mod = await importFreshRuntime('gpu_null_adapter');
    await withBrowserEnv(
      {
        window: makeWindow(),
        navigator: {
          gpu: {
            async requestAdapter() {
              return null;
            },
          },
        },
      },
      async () => {
        assert.deepEqual(await mod.detectWebGPU(), {
          supported: false,
          adapterName: 'None (No GPU Adapter)',
          reason: 'WebGPU API present, but no suitable hardware GPU adapter found.',
        });
      },
    );
  }

  // 5. requestAdapter rejects with Error -> captures err.message.
  {
    const mod = await importFreshRuntime('gpu_error_message');
    await withBrowserEnv(
      {
        window: makeWindow(),
        navigator: {
          gpu: {
            async requestAdapter() {
              throw new Error('simulated adapter failure');
            },
          },
        },
      },
      async () => {
        assert.deepEqual(await mod.detectWebGPU(), {
          supported: false,
          adapterName: 'Unavailable',
          reason: 'simulated adapter failure',
        });
      },
    );
  }

  // 6. requestAdapter rejects with object lacking message -> fallback error message.
  {
    const mod = await importFreshRuntime('gpu_error_no_message');
    await withBrowserEnv(
      {
        window: makeWindow(),
        navigator: {
          gpu: {
            async requestAdapter() {
              throw {};
            },
          },
        },
      },
      async () => {
        assert.deepEqual(await mod.detectWebGPU(), {
          supported: false,
          adapterName: 'Unavailable',
          reason: 'Failed to initialize WebGPU adapter',
        });
      },
    );
  }
});

test('installSovereignLoopbackGuard is SSR-safe, idempotent, and handles missing fetch/document', async () => {
  // Calling when window is undefined must be a no-op and must NOT block later installation.
  const mod = await importFreshRuntime('guard_ssr_then_install');
  await withBrowserEnv({ window: undefined, document: undefined }, () => {
    assert.doesNotThrow(() => mod.installSovereignLoopbackGuard());
  });

  const nativeCalls = [];
  const win = makeWindow({
    hostname: 'zoth.nullai.tech',
    fetchImpl(input, init) {
      nativeCalls.push({ input, init, receiver: this });
      return Promise.resolve(new Response('native-ok', { status: 200 }));
    },
  });
  const clickListeners = [];
  const doc = {
    addEventListener(type, handler, useCapture) {
      clickListeners.push({ type, handler, useCapture });
    },
    getElementById() {
      return null;
    },
  };

  await withBrowserEnv({ window: win, document: doc }, () => {
    mod.installSovereignLoopbackGuard();
    const wrappedFetch = win.fetch;
    // Second call must be an idempotent no-op.
    mod.installSovereignLoopbackGuard();
    assert.equal(win.fetch, wrappedFetch);
    assert.equal(clickListeners.length, 1);
    assert.equal(clickListeners[0].type, 'click');
    assert.equal(clickListeners[0].useCapture, true);
  });

  // Also safe when window exists without fetch or document.
  const modMinimal = await importFreshRuntime('guard_minimal_window');
  await withBrowserEnv(
    { window: makeWindow({ hostname: 'zoth.nullai.tech' }), document: undefined },
    () => {
      assert.doesNotThrow(() => modMinimal.installSovereignLoopbackGuard());
    },
  );
});

test('installSovereignLoopbackGuard intercepts loopback fetch on remote origins and passes through otherwise', async () => {
  const mod = await importFreshRuntime('guard_fetch');
  const nativeCalls = [];
  const win = makeWindow({
    hostname: 'zoth.nullai.tech',
    protocol: 'https:',
    fetchImpl(input, init) {
      nativeCalls.push({ input, init, receiver: this });
      return Promise.resolve(new Response('ok', { status: 200 }));
    },
  });

  await withBrowserEnv({ window: win, document: undefined }, async () => {
    mod.installSovereignLoopbackGuard();

    // All loopback URL forms on remote runtime return synthetic 503 JSON without hitting native fetch.
    const blockedInputs = [
      `http://${LOOPBACK_IPV4}:8094/api/health`,
      `https://${LOOPBACK_IPV4}/status`,
      'http://localhost:3000/api/ping',
      'HTTPS://LOCALHOST/v1',
      `http://${UNSPECIFIED_IPV4}:9000/rpc`,
      'http://[::1]:5173/events',
      { url: `http://${LOOPBACK_IPV4}:11434/api/tags` },
      new URL('http://localhost:7777/check'),
    ];

    for (const input of blockedInputs) {
      const response = await win.fetch(input, { method: 'GET' });
      assert.equal(response.status, 503);
      assert.equal(response.statusText, 'Client-Side In-Browser Mode');
      assert.equal(response.headers.get('content-type'), 'application/json');
      assert.deepEqual(await response.json(), {
        ok: false,
        status: 'browser_client_mode',
        offline: true,
        message: 'Public HTTPS runtime active — executing client-side in-browser engine.',
      });
    }
    assert.equal(nativeCalls.length, 0, 'blocked loopback calls must never hit native fetch');

    // Non-loopback URLs pass through to native fetch with bound window receiver.
    const allowedInputs = [
      'https://example.test/api/tools',
      '/api/relative-route',
      'https://localhost.example.test/status',
      '',
      null,
    ];
    for (const input of allowedInputs) {
      const init = { method: 'HEAD' };
      const response = await win.fetch(input, init);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'ok');
    }
    assert.equal(nativeCalls.length, allowedInputs.length);
    assert.equal(nativeCalls[0].receiver, win);
    assert.deepEqual(nativeCalls[0].init, { method: 'HEAD' });

    // Switching to local runtime dynamically allows loopback fetches through to native fetch.
    win.location.hostname = 'localhost';
    const localUrl = `http://${LOOPBACK_IPV4}:8094/api/health`;
    const localRes = await win.fetch(localUrl, { method: 'POST' });
    assert.equal(localRes.status, 200);
    assert.equal(nativeCalls.at(-1).input, localUrl);
    assert.deepEqual(nativeCalls.at(-1).init, { method: 'POST' });
  });
});

test('installSovereignLoopbackGuard intercepts loopback anchor clicks on remote origins only', async () => {
  const mod = await importFreshRuntime('guard_clicks');
  let clickHandler = null;
  const scrolled = [];
  const elements = new Map();

  const win = makeWindow({ hostname: 'zoth.nullai.tech', protocol: 'https:' });
  const doc = {
    addEventListener(type, handler, useCapture) {
      if (type === 'click' && useCapture === true) {
        clickHandler = handler;
      }
    },
    getElementById(id) {
      return elements.get(id) || null;
    },
  };

  function makeDeck(id) {
    return {
      scrollIntoView(opts) {
        scrolled.push({ id, opts });
      },
    };
  }

  function dispatchClick(href, { hasAnchor = true, hasTarget = true } = {}) {
    let prevented = false;
    const anchor = hasAnchor
      ? {
          getAttribute(attr) {
            return attr === 'href' ? href : null;
          },
        }
      : null;
    const event = {
      target: hasTarget
        ? {
            closest(selector) {
              return selector === 'a[href]' ? anchor : null;
            },
          }
        : null,
      preventDefault() {
        prevented = true;
      },
    };
    clickHandler(event);
    return prevented;
  }

  await withBrowserEnv({ window: win, document: doc }, () => {
    mod.installSovereignLoopbackGuard();
    assert.equal(typeof clickHandler, 'function');

    // Remote click on loopback link prefers enclave-workstation-deck over client-workstation-deck.
    elements.set('enclave-workstation-deck', makeDeck('enclave-workstation-deck'));
    elements.set('client-workstation-deck', makeDeck('client-workstation-deck'));
    assert.equal(dispatchClick(`http://${LOOPBACK_IPV4}:8094/console`), true);
    assert.deepEqual(scrolled, [
      { id: 'enclave-workstation-deck', opts: { behavior: 'smooth', block: 'start' } },
    ]);

    // Falls back to client-workstation-deck when enclave deck is absent.
    scrolled.length = 0;
    elements.delete('enclave-workstation-deck');
    assert.equal(dispatchClick('https://localhost:3000/tools/demo'), true);
    assert.deepEqual(scrolled, [
      { id: 'client-workstation-deck', opts: { behavior: 'smooth', block: 'start' } },
    ]);

    // Still prevents default cleanly when neither deck exists.
    scrolled.length = 0;
    elements.clear();
    assert.equal(dispatchClick('http://[::1]:4000/'), true);
    assert.deepEqual(scrolled, []);

    // Non-loopback links, empty hrefs, and non-anchor targets are untouched.
    assert.equal(dispatchClick('https://example.test/docs'), false);
    assert.equal(dispatchClick('/tmp/demo/doc'), false);
    assert.equal(dispatchClick(''), false);
    assert.equal(dispatchClick(null), false);
    assert.equal(dispatchClick('http://localhost:3000/', { hasAnchor: false }), false);
    assert.equal(dispatchClick('http://localhost:3000/', { hasTarget: false }), false);

    // Local runtime never intercepts loopback anchor clicks.
    elements.set('enclave-workstation-deck', makeDeck('enclave-workstation-deck'));
    win.location.hostname = 'localhost';
    assert.equal(dispatchClick(`http://${LOOPBACK_IPV4}:8094/console`), false);
    assert.deepEqual(scrolled, []);
  });
});

test('useSovereignRuntime derives local_sovereign, public_webgpu, and public_standard states accurately', async () => {
  // Calling outside an active hook harness throws TypeError.
  assert.throws(() => {
    useSovereignRuntime();
  }, TypeError);

  const sampleTool = Object.freeze({ id: 'demo-workstation' });

  // 1. Local origin + WebGPU adapter available.
  {
    const mod = await importFreshRuntime('hook_local_gpu');
    const adapter = { name: 'Local Demo GPU' };
    await withBrowserEnv(
      {
        window: makeWindow({ hostname: 'localhost' }),
        navigator: { gpu: { async requestAdapter() { return adapter; } } },
      },
      async () => {
        const { initialResult, settledResult, capturedEffects } = await mountRuntimeHook(
          mod.useSovereignRuntime,
        );
        assert.equal(capturedEffects.length, 1);
        assert.deepEqual(capturedEffects[0].deps, []);

        assert.equal(initialResult.isLocal, true);
        assert.equal(initialResult.hasWebGPU, false);
        assert.equal(initialResult.hasWebMCP, true);
        assert.equal(initialResult.gpuDetails, null);
        assert.equal(initialResult.isCheckingGPU, true);
        assert.equal(initialResult.runtimeMode, 'local_sovereign');
        assert.equal(initialResult.badgeLabel, 'ZOTHOS NODE + IN-BROWSER');
        assert.equal(initialResult.badgeColor, '#10B981');

        assert.equal(settledResult.isLocal, true);
        assert.equal(settledResult.hasWebGPU, true);
        assert.equal(settledResult.hasWebMCP, true);
        assert.equal(settledResult.isCheckingGPU, false);
        assert.equal(settledResult.gpuDetails.supported, true);
        assert.equal(settledResult.gpuDetails.adapterName, 'Local Demo GPU');
        assert.equal(settledResult.runtimeMode, 'local_sovereign');
        assert.equal(settledResult.badgeLabel, 'ZOTHOS NODE + IN-BROWSER');
        assert.equal(settledResult.evaluateTool(sampleTool).mode, 'local_node');
        assert.equal(settledResult.evaluateTool(null).mode, 'in_browser_godmode');
      },
    );
  }

  // 2. Remote origin + WebGPU adapter available -> public_webgpu.
  {
    const mod = await importFreshRuntime('hook_remote_gpu');
    const adapter = { name: 'Browser Tensor GPU' };
    await withBrowserEnv(
      {
        window: makeWindow({ hostname: 'zoth.nullai.tech', protocol: 'https:' }),
        navigator: { gpu: { async requestAdapter() { return adapter; } } },
      },
      async () => {
        const { initialResult, settledResult } = await mountRuntimeHook(mod.useSovereignRuntime);

        assert.equal(initialResult.isLocal, false);
        assert.equal(initialResult.runtimeMode, 'public_standard');
        assert.equal(initialResult.isCheckingGPU, true);

        assert.equal(settledResult.isLocal, false);
        assert.equal(settledResult.hasWebGPU, true);
        assert.equal(settledResult.hasWebMCP, true);
        assert.equal(settledResult.isCheckingGPU, false);
        assert.equal(settledResult.gpuDetails.supported, true);
        assert.equal(settledResult.runtimeMode, 'public_webgpu');
        assert.equal(settledResult.badgeLabel, '100% FREE · WEBGPU ACTIVE');
        assert.equal(settledResult.badgeColor, '#10B981');
        assert.match(settledResult.badgeTooltip, /WebGPU/i);
        assert.equal(settledResult.evaluateTool(sampleTool).mode, 'in_browser_webgpu');
        assert.equal(settledResult.evaluateTool(sampleTool).isLocal, false);
      },
    );
  }

  // 3. Remote origin + no WebGPU -> public_standard.
  {
    const mod = await importFreshRuntime('hook_remote_standard');
    await withBrowserEnv(
      {
        window: makeWindow({ hostname: 'zoth.nullai.tech', protocol: 'https:' }),
        navigator: {},
      },
      async () => {
        const { settledResult } = await mountRuntimeHook(mod.useSovereignRuntime);

        assert.equal(settledResult.isLocal, false);
        assert.equal(settledResult.hasWebGPU, false);
        assert.equal(settledResult.hasWebMCP, true);
        assert.equal(settledResult.isCheckingGPU, false);
        assert.equal(settledResult.gpuDetails.supported, false);
        assert.equal(settledResult.runtimeMode, 'public_standard');
        assert.equal(settledResult.badgeLabel, '100% FREE · OPEN ACCESS');
        assert.equal(settledResult.badgeColor, '#10B981');
        assert.match(settledResult.badgeTooltip, /Open Access/i);
        assert.equal(settledResult.evaluateTool(sampleTool).mode, 'in_browser_godmode');
        assert.equal(settledResult.evaluateTool(sampleTool).isLocal, false);
      },
    );
  }
});
