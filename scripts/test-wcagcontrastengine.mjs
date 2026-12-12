import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  WCG_VERSION,
  MIN_RATIOS,
  LEVEL_THRESHOLDS,
  hexToRgb,
  rgbToHex,
  relLum,
  calcRatio,
  calcApca,
  classifyPair,
  autoFixColor,
  buildRamp,
  parsePalette,
  auditPalette,
} from '../src/utils/wcagContrastEngine.js';

describe('wcagContrastEngine constants and metadata', () => {
  it('exports a valid semver WCG_VERSION string', () => {
    assert.equal(typeof WCG_VERSION, 'string');
    assert.match(WCG_VERSION, /^\d+\.\d+\.\d+$/);
    assert.equal(WCG_VERSION, '1.2.0');
  });

  it('exports WCAG 2.2 MIN_RATIOS thresholds', () => {
    assert.deepEqual(MIN_RATIOS, {
      'AA-N': 4.5,
      'AA-L': 3.0,
      'AAA-N': 7.0,
      'AAA-L': 4.5,
    });
  });

  it('exports LEVEL_THRESHOLDS sorted descending by minimum ratio', () => {
    assert.equal(LEVEL_THRESHOLDS.length, 4);
    for (let i = 1; i < LEVEL_THRESHOLDS.length; i++) {
      assert.ok(
        LEVEL_THRESHOLDS[i - 1].min >= LEVEL_THRESHOLDS[i].min,
        'Expected LEVEL_THRESHOLDS to be non-increasing',
      );
    }
    for (const entry of LEVEL_THRESHOLDS) {
      assert.equal(entry.min, MIN_RATIOS[entry.level]);
    }
  });
});

describe('hexToRgb and rgbToHex conversions', () => {
  it('parses 6-digit hex with and without # prefix and mixed case', () => {
    assert.deepEqual(hexToRgb('#000000'), { r: 0, g: 0, b: 0 });
    assert.deepEqual(hexToRgb('#ffffff'), { r: 255, g: 255, b: 255 });
    assert.deepEqual(hexToRgb('#FF8010'), { r: 255, g: 128, b: 16 });
    assert.deepEqual(hexToRgb('38bdf8'), { r: 56, g: 189, b: 248 });
    assert.deepEqual(hexToRgb('#090A0F  '), { r: 9, g: 10, b: 15 });
  });

  it('expands 3-digit shorthand hex strings', () => {
    assert.deepEqual(hexToRgb('#000'), { r: 0, g: 0, b: 0 });
    assert.deepEqual(hexToRgb('#fff'), { r: 255, g: 255, b: 255 });
    assert.deepEqual(hexToRgb('#f0a'), { r: 255, g: 0, b: 170 });
    assert.deepEqual(hexToRgb('3c9'), { r: 51, g: 204, b: 153 });
  });

  it('strips alpha channel from 8-digit RGBA hex strings', () => {
    assert.deepEqual(hexToRgb('#12345680'), { r: 0x12, g: 0x34, b: 0x56 });
    assert.deepEqual(hexToRgb('abcdef00'), { r: 0xab, g: 0xcd, b: 0xef });
    assert.deepEqual(hexToRgb('#ff0000ff'), { r: 255, g: 0, b: 0 });
  });

  it('falls back to default sky-blue RGB on invalid or empty inputs', () => {
    const fallback = { r: 56, g: 189, b: 248 };
    assert.deepEqual(hexToRgb(''), fallback);
    assert.deepEqual(hexToRgb(null), fallback);
    assert.deepEqual(hexToRgb(undefined), fallback);
    assert.deepEqual(hexToRgb('not-hex'), fallback);
    assert.deepEqual(hexToRgb('#ggg'), fallback);
    assert.deepEqual(hexToRgb('   #ffffff'), fallback);
  });

  it('formats RGB objects to lowercase #rrggbb with clamping and rounding', () => {
    assert.equal(rgbToHex({ r: 0, g: 0, b: 0 }), '#000000');
    assert.equal(rgbToHex({ r: 255, g: 255, b: 255 }), '#ffffff');
    assert.equal(rgbToHex({ r: 9, g: 10, b: 15 }), '#090a0f');
    assert.equal(rgbToHex({ r: -25, g: 300, b: 127.6 }), '#00ff80');
    assert.equal(rgbToHex({ r: 0.4, g: 254.6, b: 15.2 }), '#00ff0f');
  });

  it('round-trips canonical #rrggbb colors losslessly', () => {
    const samples = ['#000000', '#ffffff', '#090a0f', '#38bdf8', '#d4af37', '#767676', '#10b981'];
    for (const hex of samples) {
      assert.equal(rgbToHex(hexToRgb(hex)), hex);
    }
  });
});

describe('relLum and calcRatio (WCAG 2.2 luminance & contrast)', () => {
  it('computes exact boundary luminances for black, white, and RGB primaries', () => {
    assert.equal(relLum(0, 0, 0), 0);
    assert.ok(Math.abs(relLum(255, 255, 255) - 1) < 1e-12);
    assert.ok(Math.abs(relLum(255, 0, 0) - 0.2126) < 1e-12);
    assert.ok(Math.abs(relLum(0, 255, 0) - 0.7152) < 1e-12);
    assert.ok(Math.abs(relLum(0, 0, 255) - 0.0722) < 1e-12);
    const sum = relLum(255, 0, 0) + relLum(0, 255, 0) + relLum(0, 0, 255);
    assert.ok(Math.abs(sum - 1) < 1e-12);
  });

  it('handles both linear (<= 0.04045) and gamma (> 0.04045) sRGB segments monotonically', () => {
    const low = relLum(10, 10, 10);
    const expectedLow = (10 / 255) / 12.92;
    assert.ok(Math.abs(low - expectedLow) < 1e-12);

    const above = relLum(11, 11, 11);
    const expectedAbove = Math.pow(((11 / 255) + 0.055) / 1.055, 2.4);
    assert.ok(Math.abs(above - expectedAbove) < 1e-12);
    assert.ok(above > low);

    let prev = -1;
    for (let v = 0; v <= 255; v += 15) {
      const lum = relLum(v, v, v);
      assert.ok(lum > prev, `Expected luminance to increase at channel value ${v}`);
      prev = lum;
    }
  });

  it('computes WCAG 2.2 contrast ratios accurately and symmetrically within [1, 21]', () => {
    const black = { r: 0, g: 0, b: 0 };
    const white = { r: 255, g: 255, b: 255 };
    const accent = { r: 56, g: 189, b: 248 };
    const slate = { r: 15, g: 23, b: 42 };

    assert.ok(Math.abs(calcRatio(black, white) - 21) < 1e-9);
    assert.ok(Math.abs(calcRatio(white, black) - 21) < 1e-9);
    assert.equal(calcRatio(accent, accent), 1);
    assert.equal(calcRatio(black, black), 1);
    assert.equal(calcRatio(white, white), 1);

    const ab = calcRatio(accent, slate);
    const ba = calcRatio(slate, accent);
    assert.equal(ab, ba);
    assert.ok(ab >= 1 && ab <= 21);

    // Classic WCAG AA boundary gray #767676 on #ffffff (~4.54:1)
    const boundaryGray = hexToRgb('#767676');
    const ratio = calcRatio(boundaryGray, white);
    assert.ok(ratio > 4.5 && ratio < 4.6, `Expected ~4.54, got ${ratio}`);
  });
});

describe('calcApca (APCA 0.98G perceptual contrast)', () => {
  it('returns positive Lc for dark text on light background and negative Lc for light on dark', () => {
    const black = { r: 0, g: 0, b: 0 };
    const white = { r: 255, g: 255, b: 255 };

    const darkOnLight = calcApca(black, white);
    const lightOnDark = calcApca(white, black);

    assert.ok(darkOnLight > 100 && darkOnLight <= 108, `Unexpected darkOnLight Lc: ${darkOnLight}`);
    assert.ok(lightOnDark < -100 && lightOnDark >= -110, `Unexpected lightOnDark Lc: ${lightOnDark}`);
    assert.notEqual(Math.abs(darkOnLight), Math.abs(lightOnDark));
  });

  it('returns 0 for identical colors and sub-threshold low-contrast pairs', () => {
    const mid = { r: 120, g: 120, b: 120 };
    assert.equal(calcApca(mid, mid), 0);
    assert.equal(calcApca({ r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }), 0);
    assert.equal(calcApca({ r: 255, g: 255, b: 255 }, { r: 255, g: 255, b: 255 }), 0);
    // Very slight difference falls under the +/-0.1 SAPC clamp
    assert.equal(calcApca({ r: 128, g: 128, b: 128 }, { r: 130, g: 130, b: 130 }), 0);
    assert.equal(calcApca({ r: 130, g: 130, b: 130 }, { r: 128, g: 128, b: 128 }), 0);
  });

  it('handles both soft-clamped dark text (yTxt <= 0.022) and normal text (yTxt > 0.022) rounded to 0.1', () => {
    const veryDark = hexToRgb('#101010');
    const midDark = hexToRgb('#555555');
    const lightBg = hexToRgb('#f5f5f5');
    const darkBg = hexToRgb('#0a0a0a');

    const a = calcApca(veryDark, lightBg);
    const b = calcApca(midDark, lightBg);
    const c = calcApca(midDark, darkBg);

    assert.ok(a > b && b > 40);
    assert.ok(c < -10);
    for (const v of [a, b, c]) {
      assert.equal(v, Math.round(v * 10) / 10);
    }
  });
});

describe('classifyPair', () => {
  const white = { r: 255, g: 255, b: 255 };

  it('classifies sub-3.0 pairs as NONE with failing label', () => {
    const res = classifyPair(hexToRgb('#aaaaaa'), white);
    assert.ok(res.ratio < 3.0);
    assert.equal(res.best, 'NONE');
    assert.equal(res.label, 'FAIL · BELOW AA-LARGE');
    assert.equal(res.aaLarge, false);
    assert.equal(res.aaNormal, false);
    assert.equal(res.aaaLarge, false);
    assert.equal(res.aaaNormal, false);
    assert.deepEqual(res.passes, {
      'AA-N': false,
      'AA-L': false,
      'AAA-N': false,
      'AAA-L': false,
    });
  });

  it('classifies pairs between 3.0 and 4.5 as AA-L only', () => {
    // #888888 on #ffffff is ~3.54:1
    const res = classifyPair(hexToRgb('#888888'), white);
    assert.ok(res.ratio >= 3.0 && res.ratio < 4.5);
    assert.equal(res.best, 'AA-L');
    assert.equal(res.label, 'AA-L ✓');
    assert.equal(res.aaLarge, true);
    assert.equal(res.aaNormal, false);
    assert.equal(res.aaaLarge, false);
    assert.equal(res.aaaNormal, false);
  });

  it('classifies pairs between 4.5 and 7.0 as passing AA-N and AAA-L', () => {
    // #767676 on #ffffff is ~4.54:1
    const res = classifyPair(hexToRgb('#767676'), white);
    assert.ok(res.ratio >= 4.5 && res.ratio < 7.0);
    assert.equal(res.best, 'AAA-L');
    assert.equal(res.label, 'AAA-L ✓');
    assert.equal(res.aaLarge, true);
    assert.equal(res.aaNormal, true);
    assert.equal(res.aaaLarge, true);
    assert.equal(res.aaaNormal, false);
  });

  it('classifies pairs >= 7.0 as AAA-N with all flags passing', () => {
    const res = classifyPair(hexToRgb('#000000'), white);
    assert.equal(res.ratio, 21);
    assert.equal(res.best, 'AAA-N');
    assert.equal(res.label, 'AAA-N ✓');
    assert.equal(res.aaLarge, true);
    assert.equal(res.aaNormal, true);
    assert.equal(res.aaaLarge, true);
    assert.equal(res.aaaNormal, true);
    assert.deepEqual(res.passes, {
      'AA-N': true,
      'AA-L': true,
      'AAA-N': true,
      'AAA-L': true,
    });
  });
});

describe('autoFixColor', () => {
  it('lifts a low-contrast chromatic color on a dark background to reach AA-N while preserving non-grayscale hue', () => {
    const fg = hexToRgb('#1e3a5f');
    const bg = hexToRgb('#090a0f');
    const fgBefore = { ...fg };
    const bgBefore = { ...bg };

    const fixed = autoFixColor(fg, bg, 4.5);

    assert.equal(fixed.achieved, true);
    assert.ok(fixed.ratio >= 4.5, `Expected ratio >= 4.5, got ${fixed.ratio}`);
    assert.equal(fixed.hex, rgbToHex(fixed.rgb));
    assert.equal(fixed.ratio, Math.round(calcRatio(fixed.rgb, bg) * 100) / 100);
    // Blue channel should remain dominant for a blue hue family
    assert.ok(fixed.rgb.b > fixed.rgb.r, 'Expected blue dominance to be preserved');
    // Inputs must not be mutated
    assert.deepEqual(fg, fgBefore);
    assert.deepEqual(bg, bgBefore);
  });

  it('darkens a low-contrast color on a white background to meet AAA-N (7.0)', () => {
    const fg = hexToRgb('#f59e0b');
    const bg = hexToRgb('#ffffff');
    const fixed = autoFixColor(fg, bg, 7.0);

    assert.equal(fixed.achieved, true);
    assert.ok(fixed.ratio >= 7.0, `Expected ratio >= 7.0, got ${fixed.ratio}`);
    assert.equal(fixed.hex, rgbToHex(fixed.rgb));
  });

  it('handles achromatic gray inputs and green/red hue sectors cleanly', () => {
    const darkBg = hexToRgb('#0b0d14');
    const lightBg = hexToRgb('#fafafa');

    for (const hex of ['#333333', '#15803d', '#b91c1c']) {
      const fixedDark = autoFixColor(hexToRgb(hex), darkBg);
      assert.equal(fixedDark.achieved, true);
      assert.ok(fixedDark.ratio >= 4.5);

      const fixedLight = autoFixColor(hexToRgb(hex), lightBg, 4.5);
      assert.equal(fixedLight.achieved, true);
      assert.ok(fixedLight.ratio >= 4.5);
    }
  });

  it('sets achieved=false and falls back to best extreme when target is unreachable', () => {
    // Against mid-gray #808080, max possible ratio is with #000 (~5.28:1), so 7.0 is unreachable
    const midBg = hexToRgb('#808080');
    const fixed = autoFixColor(hexToRgb('#777777'), midBg, 7.0);

    assert.equal(fixed.achieved, false);
    assert.equal(fixed.hex, '#000000');
    assert.deepEqual(fixed.rgb, { r: 0, g: 0, b: 0 });
    assert.ok(fixed.ratio > 5.0 && fixed.ratio < 7.0);

    // Impossible target (> 21) against dark background falls back to white
    const impossible = autoFixColor(hexToRgb('#38bdf8'), hexToRgb('#090a0f'), 25);
    assert.equal(impossible.achieved, false);
    assert.equal(impossible.hex, '#ffffff');
  });

  it('uses safe default foreground when fgRgb is null or non-object', () => {
    const bg = hexToRgb('#090a0f');
    const fromNull = autoFixColor(null, bg, 4.5);
    const fromDefault = autoFixColor({ r: 56, g: 189, b: 248 }, bg, 4.5);

    assert.deepEqual(fromNull, fromDefault);
    assert.equal(fromNull.achieved, true);
    assert.ok(fromNull.ratio >= 4.5);
  });
});

describe('buildRamp', () => {
  it('builds a descending contrast ramp with default count=5 and formatted labels', () => {
    const ramp = buildRamp(hexToRgb('#38bdf8'), hexToRgb('#090a0f'));

    assert.equal(ramp.length, 5);
    for (let i = 0; i < ramp.length; i++) {
      const item = ramp[i];
      assert.match(item.hex, /^#[0-9a-f]{6}$/);
      assert.equal(typeof item.ratio, 'number');
      assert.ok(item.ratio >= 1 && item.ratio <= 21);
      assert.ok(item.l >= 3 && item.l <= 97);
      assert.equal(item.label, `Step ${i + 1} · ${item.ratio}:1`);
      if (i > 0) {
        assert.ok(ramp[i - 1].ratio >= item.ratio, 'Expected ramp sorted descending by ratio');
      }
    }
  });

  it('supports custom counts including 0, 1, and large ramps with lightness clamping', () => {
    const bg = hexToRgb('#ffffff');
    assert.deepEqual(buildRamp(hexToRgb('#d4af37'), bg, 0), []);

    const single = buildRamp(hexToRgb('#d4af37'), bg, 1);
    assert.equal(single.length, 1);
    assert.equal(single[0].l, 50);

    const wide = buildRamp(hexToRgb('#808080'), bg, 15);
    assert.equal(wide.length, 15);
    for (const item of wide) {
      assert.ok(item.l >= 3 && item.l <= 97, `Lightness out of clamp bounds: ${item.l}`);
    }
  });
});

describe('parsePalette', () => {
  it('parses mixed delimiters, normalizes 3/6/8-digit hexes, and deduplicates preserving order', () => {
    const raw = [
      '#FFF, #ffffff; ffffffaa',
      '  #090A0F  ',
      '38BDF8; #f0a',
      '#ff00aa, invalid-entry, #12, #12345, #1234567, #123456789, , ;',
      '10b981',
    ].join('\n');

    assert.deepEqual(parsePalette(raw), [
      '#ffffff',
      '#090a0f',
      '#38bdf8',
      '#ff00aa',
      '#10b981',
    ]);
  });

  it('returns an empty array for empty, whitespace, or nullish inputs', () => {
    assert.deepEqual(parsePalette(''), []);
    assert.deepEqual(parsePalette('   \n , ; '), []);
    assert.deepEqual(parsePalette(null), []);
    assert.deepEqual(parsePalette(undefined), []);
    assert.deepEqual(parsePalette('not a color, #xyz, #1234'), []);
  });
});

describe('auditPalette and end-to-end remediation workflow', () => {
  it('audits a mixed palette against default dark background and computes exact summary counts', () => {
    const report = auditPalette(['#ffffff', '#38bdf8', '#222430', '#11121a']);

    assert.equal(report.target, 'AA-N');
    assert.equal(report.bg, '#090a0f');
    assert.equal(report.total, 4);
    assert.equal(report.rowCount, 4);
    assert.equal(report.passCount + report.failCount, 4);
    assert.equal(report.passCount, 2);
    assert.equal(report.failCount, 2);
    assert.deepEqual(report.conformant, ['#ffffff', '#38bdf8']);
    assert.deepEqual(report.failing, ['#222430', '#11121a']);
    assert.ok(report.worst !== null);
    assert.equal(report.worst.hex, '#11121a');
    assert.ok(report.worst.ratio < 4.5);

    for (const row of report.rows) {
      assert.match(row.hex, /^#[0-9a-f]{6}$/);
      assert.equal(typeof row.ratio, 'number');
      assert.equal(typeof row.apca, 'number');
      assert.equal(typeof row.best, 'string');
      assert.equal(typeof row.pass, 'boolean');
      assert.equal(typeof row.passes['AA-N'], 'boolean');
    }
  });

  it('respects stricter and looser target levels (AA-L vs AAA-N) on light backgrounds', () => {
    // #767676 on #ffffff (~4.54:1): passes AA-L, AA-N, AAA-L; fails AAA-N
    const aaLarge = auditPalette(['#767676'], '#ffffff', 'AA-L');
    const aaaNormal = auditPalette(['#767676'], '#ffffff', 'AAA-N');

    assert.equal(aaLarge.passCount, 1);
    assert.equal(aaLarge.failCount, 0);
    assert.equal(aaLarge.worst, null);

    assert.equal(aaaNormal.passCount, 0);
    assert.equal(aaaNormal.failCount, 1);
    assert.deepEqual(aaaNormal.failing, ['#767676']);
    assert.equal(aaaNormal.worst.hex, '#767676');
  });

  it('handles empty or nullish palette inputs gracefully', () => {
    for (const input of [[], null, undefined]) {
      const report = auditPalette(input, '#090A0F', 'AA-N');
      assert.equal(report.total, 0);
      assert.equal(report.rowCount, 0);
      assert.equal(report.passCount, 0);
      assert.equal(report.failCount, 0);
      assert.equal(report.worst, null);
      assert.deepEqual(report.conformant, []);
      assert.deepEqual(report.failing, []);
      assert.deepEqual(report.rows, []);
    }
  });

  it('integrates parsePalette -> auditPalette -> autoFixColor deterministically', () => {
    const bgHex = '#090a0f';
    const raw = '#ffffff, #1e293b; #334155\n#38bdf8, #1e293b';
    const parsed = parsePalette(raw);
    const initial = auditPalette(parsed, bgHex, 'AA-N');

    assert.ok(initial.failCount > 0);

    const bgRgb = hexToRgb(bgHex);
    const remediated = parsed.map((hex) => {
      const row = initial.rows.find((r) => r.hex === hex);
      return row.pass ? hex : autoFixColor(hexToRgb(hex), bgRgb, MIN_RATIOS['AA-N']).hex;
    });

    const after = auditPalette(remediated, bgHex, 'AA-N');
    assert.equal(after.failCount, 0);
    assert.equal(after.passCount, parsed.length);
    assert.equal(after.worst, null);

    // Determinism check
    assert.deepEqual(auditPalette(remediated, bgHex, 'AA-N'), after);
  });
});
