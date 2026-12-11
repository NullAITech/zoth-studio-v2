/**
 * Deterministic zero-dependency unit tests for src/utils/robotsTxtEngine.js
 * Run with: node --test scripts/test-robotstxtengine.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ROBOTS_TXT_ENGINE_VERSION,
  parseRobotsTxt,
  matchRule,
  evaluateBot,
  computeCrawlabilityScore,
  auditRobotsTxt,
  summarizeAudit,
} from '../src/utils/robotsTxtEngine.js';

describe('ROBOTS_TXT_ENGINE_VERSION', () => {
  it('exports the expected semantic version string', () => {
    assert.equal(ROBOTS_TXT_ENGINE_VERSION, '1.0.2');
    assert.match(ROBOTS_TXT_ENGINE_VERSION, /^\d+\.\d+\.\d+$/);
  });
});

describe('parseRobotsTxt', () => {
  it('handles null, undefined, empty, and comment-only inputs cleanly', () => {
    for (const input of [null, undefined, '', '   \n\n  ', '# comment only\n# second line']) {
      const parsed = parseRobotsTxt(input);
      assert.deepEqual(parsed.groups, []);
      assert.deepEqual(parsed.sitemaps, []);
      assert.equal(parsed.seenAny, false);
      assert.equal(parsed.raw, input == null ? '' : input);
    }
  });

  it('coerces non-string primitives without throwing', () => {
    const parsed = parseRobotsTxt(42);
    assert.equal(parsed.raw, '42');
    assert.deepEqual(parsed.groups, []);
    assert.deepEqual(parsed.sitemaps, []);
    assert.equal(parsed.seenAny, false);
  });

  it('parses multi-agent groups, rules, inline comments, CRLF endings, and 1-based line numbers', () => {
    const body = [
      '# Leading header comment',
      'User-Agent: GPTBot',
      'User-agent: ClaudeBot  # inline comment',
      'Allow: /docs/  # permit docs',
      'Disallow: /private/',
      '',
      'User-agent: *',
      'Disallow: /admin',
      'Disallow:',
      'Sitemap: https://example.org/sitemap.xml',
      'Sitemap: https://example.org/news-sitemap.xml # secondary',
    ].join('\r\n');

    const parsed = parseRobotsTxt(body);
    assert.equal(parsed.seenAny, true);
    assert.equal(parsed.raw, body);
    assert.deepEqual(parsed.sitemaps, [
      'https://example.org/sitemap.xml',
      'https://example.org/news-sitemap.xml',
    ]);
    assert.equal(parsed.groups.length, 2);

    assert.deepEqual(parsed.groups[0], {
      agents: ['gptbot', 'claudebot'],
      rules: [
        { type: 'allow', pattern: '/docs/', lineNum: 4 },
        { type: 'disallow', pattern: '/private/', lineNum: 5 },
      ],
    });

    assert.deepEqual(parsed.groups[1], {
      agents: ['*'],
      rules: [
        { type: 'disallow', pattern: '/admin', lineNum: 8 },
        { type: 'disallow', pattern: '', lineNum: 9 },
      ],
    });
  });

  it('preserves trailing user-agent groups with no rules and orphan rules before any user-agent', () => {
    const trailingOnly = parseRobotsTxt('User-agent: Googlebot\n');
    assert.equal(trailingOnly.seenAny, true);
    assert.deepEqual(trailingOnly.groups, [{ agents: ['googlebot'], rules: [] }]);

    const orphanRules = parseRobotsTxt('Disallow: /orphan\n');
    assert.equal(orphanRules.seenAny, false);
    assert.deepEqual(orphanRules.groups, [
      { agents: [], rules: [{ type: 'disallow', pattern: '/orphan', lineNum: 1 }] },
    ]);
  });

  it('ignores malformed lines without colons and non-group directives while preserving case in patterns', () => {
    const body = [
      'this line has no colon',
      'User-agent: CustomCrawler',
      'Crawl-delay: 5',
      'Host: example.org',
      'Disallow: /CaseSensitive/Path',
      'Unknown-Directive: ignored',
    ].join('\n');

    const parsed = parseRobotsTxt(body);
    assert.equal(parsed.groups.length, 1);
    assert.deepEqual(parsed.groups[0].agents, ['customcrawler']);
    assert.deepEqual(parsed.groups[0].rules, [
      { type: 'disallow', pattern: '/CaseSensitive/Path', lineNum: 5 },
    ]);
  });
});

describe('matchRule', () => {
  it('returns false for empty or falsy patterns', () => {
    assert.equal(matchRule('/anything', ''), false);
    assert.equal(matchRule('/anything', null), false);
    assert.equal(matchRule('/anything', undefined), false);
  });

  it('matches standard path prefixes case-sensitively', () => {
    assert.equal(matchRule('/admin', '/admin'), true);
    assert.equal(matchRule('/admin/users', '/admin'), true);
    assert.equal(matchRule('/administrator', '/admin'), true);
    assert.equal(matchRule('/admin', '/admin/'), false);
    assert.equal(matchRule('/admin/', '/admin/'), true);
    assert.equal(matchRule('/Admin', '/admin'), false);
  });

  it('normalizes full URLs and relative paths without a leading slash', () => {
    assert.equal(matchRule('https://example.org/blog/post?page=2', '/blog/post?page=2'), true);
    assert.equal(matchRule('https://example.org/docs#section', '/docs$'), true);
    assert.equal(matchRule('docs/api/v1', '/docs/api'), true);
    assert.equal(matchRule('docs/api/v1', '/other'), false);
  });

  it('supports wildcard (*) and end-anchor ($) operators per RFC 9309', () => {
    assert.equal(matchRule('/', '/$'), true);
    assert.equal(matchRule('/index.html', '/$'), false);

    assert.equal(matchRule('/files/report.pdf', '/*.pdf$'), true);
    assert.equal(matchRule('/files/report.pdf?download=1', '/*.pdf$'), false);

    assert.equal(matchRule('/en/private/data', '/*/private/'), true);
    assert.equal(matchRule('/a/b/private/data', '/*/private/'), true);
    assert.equal(matchRule('/private/data', '/*/private/'), false);

    assert.equal(matchRule('/anything/here', '*'), true);
    assert.equal(matchRule('/a-mid-b-tail-c', '/a*b*c$'), true);
    assert.equal(matchRule('/a-mid-b-tail-c-extra', '/a*b*c$'), false);
  });

  it('escapes regex metacharacters so patterns match literally', () => {
    assert.equal(matchRule('/data.json', '/*.json$'), true);
    assert.equal(matchRule('/dataXjson', '/*.json$'), false);

    assert.equal(matchRule('/search?q=1+2', '/search?q=1+2'), true);
    assert.equal(matchRule('/searchq=12', '/search?q=1+2'), false);

    assert.equal(matchRule('/v1/[alpha]/(x|y)', '/v1/[alpha]/(x|y)'), true);
    assert.equal(matchRule('/v1/a/x', '/v1/[alpha]/(x|y)'), false);
  });
});

describe('evaluateBot', () => {
  it('allows by default when no groups or no rules match the bot', () => {
    const empty = parseRobotsTxt('');
    assert.deepEqual(evaluateBot('Googlebot', '/page', empty), {
      allowed: true,
      reason: 'Allowed (No explicit restriction)',
      lineNum: null,
    });

    const otherBot = parseRobotsTxt('User-agent: Bingbot\nDisallow: /\n');
    assert.deepEqual(evaluateBot('Googlebot', '/page', otherBot), {
      allowed: true,
      reason: 'Allowed (No explicit restriction)',
      lineNum: null,
    });
  });

  it('prefers specific bot group over wildcard (*) group and matches bot names case-insensitively', () => {
    const parsed = parseRobotsTxt([
      'User-agent: Googlebot',
      'Disallow: /internal/',
      '',
      'User-agent: *',
      'Disallow: /',
    ].join('\n'));

    const googleAllowed = evaluateBot('GOOGLEBOT', '/public/page', parsed);
    assert.equal(googleAllowed.allowed, true);
    assert.equal(googleAllowed.reason, 'Allowed (Default permissive match)');
    assert.equal(googleAllowed.lineNum, null);

    const googleBlocked = evaluateBot('googlebot', '/internal/panel', parsed);
    assert.equal(googleBlocked.allowed, false);
    assert.equal(googleBlocked.lineNum, 2);
    assert.equal(googleBlocked.reason, "Disallowed by 'Disallow: /internal/' (line 2)");

    const unknownBot = evaluateBot('OtherBot', '/public/page', parsed);
    assert.equal(unknownBot.allowed, false);
    assert.equal(unknownBot.lineNum, 5);

    const emptyBotId = evaluateBot('', '/public/page', parsed);
    assert.equal(emptyBotId.allowed, false);
    assert.equal(emptyBotId.lineNum, 5);
  });

  it('lets a trailing specific bot group with no rules override catch-all disallow, while consecutive user-agents share rules', () => {
    const trailingEmpty = parseRobotsTxt([
      'User-agent: *',
      'Disallow: /',
      '',
      'User-agent: GPTBot',
    ].join('\n'));

    assert.deepEqual(evaluateBot('GPTBot', '/anything', trailingEmpty), {
      allowed: true,
      reason: 'Allowed (No explicit restriction)',
      lineNum: null,
    });

    const sharedGroup = parseRobotsTxt([
      'User-agent: GPTBot',
      '',
      'User-agent: *',
      'Disallow: /',
    ].join('\n'));

    assert.deepEqual(evaluateBot('GPTBot', '/anything', sharedGroup), {
      allowed: false,
      reason: "Disallowed by 'Disallow: /' (line 4)",
      lineNum: 4,
    });
  });

  it('applies longest-match precedence and allows on equal-length ties regardless of rule order', () => {
    const parsed = parseRobotsTxt([
      'User-agent: *',
      'Disallow: /private/',
      'Allow: /private/public/',
      'Allow: /tie',
      'Disallow: /tie',
      'Disallow: /tie2',
      'Allow: /tie2',
    ].join('\n'));

    const longerAllow = evaluateBot('AnyBot', '/private/public/guide', parsed);
    assert.equal(longerAllow.allowed, true);
    assert.equal(longerAllow.lineNum, 3);
    assert.equal(longerAllow.reason, "Allowed by 'Allow: /private/public/' (line 3)");

    const shorterDisallow = evaluateBot('AnyBot', '/private/notes', parsed);
    assert.equal(shorterDisallow.allowed, false);
    assert.equal(shorterDisallow.lineNum, 2);

    const tieAllowFirst = evaluateBot('AnyBot', '/tie/item', parsed);
    assert.equal(tieAllowFirst.allowed, true);
    assert.equal(tieAllowFirst.lineNum, 4);

    const tieDisallowFirst = evaluateBot('AnyBot', '/tie2/item', parsed);
    assert.equal(tieDisallowFirst.allowed, true);
    assert.equal(tieDisallowFirst.lineNum, 7);
  });

  it('handles empty Disallow: and empty Allow: directives accurately', () => {
    const parsedEmptyDisallow = parseRobotsTxt([
      'User-agent: *',
      'Disallow:',
    ].join('\n'));

    assert.deepEqual(evaluateBot('AnyBot', '/everything', parsedEmptyDisallow), {
      allowed: true,
      reason: "Allowed by empty 'Disallow:' (line 2)",
      lineNum: 2,
    });

    const mixedEmptyAndSpecific = parseRobotsTxt([
      'User-agent: *',
      'Disallow:',
      'Disallow: /secret',
    ].join('\n'));

    const blocked = evaluateBot('AnyBot', '/secret/data', mixedEmptyAndSpecific);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.lineNum, 3);

    const allowed = evaluateBot('AnyBot', '/open/data', mixedEmptyAndSpecific);
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.lineNum, 2);

    const parsedEmptyAllow = parseRobotsTxt([
      'User-agent: *',
      'Allow:',
    ].join('\n'));

    assert.deepEqual(evaluateBot('AnyBot', '/open', parsedEmptyAllow), {
      allowed: true,
      reason: 'Allowed (Default permissive match)',
      lineNum: null,
    });
  });

  it('combines rules across multiple groups targeting the same bot and accepts full URLs', () => {
    const parsed = parseRobotsTxt([
      'User-agent: PerplexityBot',
      'Disallow: /drafts/',
      'User-agent: PerplexityBot',
      'Allow: /drafts/featured/',
    ].join('\n'));

    assert.equal(
      evaluateBot('PerplexityBot', 'https://example.org/drafts/raw', parsed).allowed,
      false,
    );
    assert.equal(
      evaluateBot('PerplexityBot', 'https://example.org/drafts/featured/post', parsed).allowed,
      true,
    );
  });
});

describe('computeCrawlabilityScore', () => {
  it('computes exact additive heuristics and caps at 100', () => {
    const empty = parseRobotsTxt('');
    assert.equal(computeCrawlabilityScore(empty, 0), 50);
    assert.equal(computeCrawlabilityScore(empty, 4), 50);
    assert.equal(computeCrawlabilityScore(empty, 5), 55);

    const withSitemap = parseRobotsTxt('Sitemap: https://example.org/sitemap.xml\n');
    assert.equal(computeCrawlabilityScore(withSitemap, 0), 70);

    const withGpt = parseRobotsTxt('User-agent: GPTBot\nAllow: /\n');
    assert.equal(computeCrawlabilityScore(withGpt, 0), 65);

    const withClaude = parseRobotsTxt('User-agent: ClaudeBot\nAllow: /\n');
    assert.equal(computeCrawlabilityScore(withClaude, 0), 65);

    const withBothAi = parseRobotsTxt('User-agent: GPTBot\nUser-agent: ClaudeBot\nAllow: /\n');
    assert.equal(computeCrawlabilityScore(withBothAi, 0), 65);

    const withGoogle = parseRobotsTxt('User-agent: Googlebot\nAllow: /\n');
    assert.equal(computeCrawlabilityScore(withGoogle, 0), 60);

    const fullScore = parseRobotsTxt([
      'User-agent: Googlebot',
      'Allow: /',
      'User-agent: GPTBot',
      'Allow: /',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));
    assert.equal(computeCrawlabilityScore(fullScore, 5), 100);
    assert.equal(computeCrawlabilityScore(fullScore, 100), 100);
  });
});

describe('auditRobotsTxt & summarizeAudit', () => {
  it('returns zero findings for a clean, RFC 9309 compliant robots.txt', () => {
    const clean = parseRobotsTxt([
      'User-agent: GPTBot',
      'Disallow: /private/',
      'Allow: /',
      '',
      'User-agent: *',
      'Crawl-delay: 2',
      'Disallow: /admin/',
      '',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));

    const findings = auditRobotsTxt(clean);
    assert.deepEqual(findings, []);
    assert.deepEqual(summarizeAudit(findings), {
      total: 0,
      errors: 0,
      warnings: 0,
      infos: 0,
      ok: true,
    });
  });

  it('flags EMPTY-FILE and NO-SITEMAP on an empty document and marks summary not ok', () => {
    const parsed = parseRobotsTxt('');
    const findings = auditRobotsTxt(parsed);

    assert.deepEqual(
      findings.map(f => ({ level: f.level, code: f.code })),
      [
        { level: 'error', code: 'EMPTY-FILE' },
        { level: 'info', code: 'NO-SITEMAP' },
      ],
    );

    assert.deepEqual(summarizeAudit(findings), {
      total: 2,
      errors: 1,
      warnings: 0,
      infos: 1,
      ok: false,
    });
  });

  it('flags GLOBAL-AFTER-SPECIFIC once when catch-all precedes specific groups', () => {
    const parsed = parseRobotsTxt([
      'User-agent: *',
      'Disallow: /tmp/',
      'User-agent: Googlebot',
      'Disallow: /internal/',
      'User-agent: GPTBot',
      'Disallow: /drafts/',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));

    const findings = auditRobotsTxt(parsed);
    const matching = findings.filter(f => f.code === 'GLOBAL-AFTER-SPECIFIC');
    assert.equal(matching.length, 1);
    assert.equal(matching[0].level, 'warn');
    assert.match(matching[0].message, /googlebot/);
  });

  it('flags ALLOW-ONLY-GROUP with the first Allow rule line number', () => {
    const parsed = parseRobotsTxt([
      'User-agent: Googlebot',
      'Allow: /docs/',
      'Allow: /blog/',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));

    const findings = auditRobotsTxt(parsed);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].level, 'warn');
    assert.equal(findings[0].code, 'ALLOW-ONLY-GROUP');
    assert.equal(findings[0].line, 2);
  });

  it('flags ROOT-DISALLOW only on catch-all (*) groups, not specific bots', () => {
    const specificRoot = parseRobotsTxt([
      'User-agent: ScraperBot',
      'Disallow: /',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));
    assert.equal(
      auditRobotsTxt(specificRoot).some(f => f.code === 'ROOT-DISALLOW'),
      false,
    );

    const globalRoot = parseRobotsTxt([
      'User-agent: *',
      'Disallow: /',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));
    const findings = auditRobotsTxt(globalRoot);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].level, 'error');
    assert.equal(findings[0].code, 'ROOT-DISALLOW');
    assert.equal(findings[0].line, 2);
  });

  it('flags relative/non-http sitemaps and case-insensitive duplicate sitemaps', () => {
    const parsed = parseRobotsTxt([
      'User-agent: *',
      'Disallow: /admin/',
      'Sitemap: /sitemap.xml',
      'Sitemap: ftp://example.org/sitemap.xml',
      'Sitemap: https://example.org/sitemap.xml',
      'Sitemap: HTTPS://EXAMPLE.ORG/SITEMAP.XML',
    ].join('\n'));

    const findings = auditRobotsTxt(parsed);
    const relErrors = findings.filter(f => f.code === 'SITEMAP-RELATIVE');
    const dupWarnings = findings.filter(f => f.code === 'DUPLICATE-SITEMAP');

    assert.equal(relErrors.length, 2);
    assert.ok(relErrors.every(f => f.level === 'error'));
    assert.equal(dupWarnings.length, 1);
    assert.equal(dupWarnings[0].level, 'warn');
    assert.match(dupWarnings[0].message, /2 times/);
  });

  it('accepts all known directives and flags unknown/typo directives with exact line numbers', () => {
    const allKnown = parseRobotsTxt([
      'User-agent: *',
      'Allow: /public/',
      'Disallow: /private/',
      'Host: example.org',
      'Crawl-delay: 1',
      'Request-rate: 1/5',
      'Clean-param: ref /articles/',
      'Visit-time: 0200-0600',
      'Noindex: /staging/',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));

    assert.deepEqual(auditRobotsTxt(allKnown), []);

    const withTypos = parseRobotsTxt([
      'User-agent: *',
      'Disalow: /typo-one',
      'Disallow: /real-block',
      'Sitempa: https://example.org/sitemap.xml',
      'Sitemap: https://example.org/sitemap.xml',
    ].join('\n'));

    const unknowns = auditRobotsTxt(withTypos).filter(f => f.code === 'UNKNOWN-DIRECTIVE');
    assert.deepEqual(
      unknowns.map(f => ({ level: f.level, line: f.line })),
      [
        { level: 'warn', line: 2 },
        { level: 'warn', line: 4 },
      ],
    );
  });

  it('sorts findings by severity (error -> warn -> info) and ascending line number', () => {
    const parsed = parseRobotsTxt([
      'User-agent: *',
      'Disalow: /typo',
      'Disallow: /',
      'User-agent: Googlebot',
      'Allow: /docs/',
    ].join('\n'));

    const findings = auditRobotsTxt(parsed);
    assert.deepEqual(
      findings.map(f => `${f.level}:${f.code}:${f.line ?? 'null'}`),
      [
        'error:ROOT-DISALLOW:3',
        'warn:GLOBAL-AFTER-SPECIFIC:null',
        'warn:UNKNOWN-DIRECTIVE:2',
        'warn:ALLOW-ONLY-GROUP:5',
        'info:NO-SITEMAP:null',
      ],
    );

    assert.deepEqual(summarizeAudit(findings), {
      total: 5,
      errors: 1,
      warnings: 3,
      infos: 1,
      ok: false,
    });
  });

  it('handles defensive inputs in auditRobotsTxt and summarizeAudit', () => {
    const minimalFindings = auditRobotsTxt({});
    assert.deepEqual(
      minimalFindings.map(f => f.code),
      ['EMPTY-FILE', 'NO-SITEMAP'],
    );

    assert.deepEqual(summarizeAudit(null), {
      total: 0,
      errors: 0,
      warnings: 0,
      infos: 0,
      ok: true,
    });

    assert.deepEqual(
      summarizeAudit([
        { level: 'warn', code: 'W' },
        { level: 'info', code: 'I' },
        { level: 'custom', code: 'X' },
      ]),
      {
        total: 3,
        errors: 0,
        warnings: 1,
        infos: 1,
        ok: true,
      },
    );
  });
});
