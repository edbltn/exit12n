import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = join(__dirname);
const frame = readFileSync(join(here, '25-page-frame.html'), 'utf8');
const css = readFileSync(join(here, 'style', 'site.css'), 'utf8');

describe('masthead title', () => {
  const masthead = frame.slice(frame.indexOf('<header class="masthead">'), frame.indexOf('</header>'));

  it('links "REIMAGINE" and the campaign mark beside it home (Eric, Dec 2 ts 1796268684.510529)', () => {
    expect(masthead).toMatch(/<h1>\s*<a href="\/">\s*<span class="masthead-title">REIMAGINE <img src="\/style\/brand\/exit12n-logo-lockup-transparent\.svg" alt="Exit 12N" class="masthead-mark" width="1600" height="390"><\/span>\s*<\/a>\s*<\/h1>/);
    expect(masthead).not.toContain('Redesign');
    expect(masthead).not.toContain('EXIT 12N</span>');
  });

  it('keeps the mark on the event blue, its letters as tall as the capitals and on their baseline', () => {
    // Titan One's capitals stand 0.710 em on the baseline; the lockup's white letters run from y 88.12 to 301.86 of its 390.
    const rule = /\.masthead-mark\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/background(-color)?:\s*#2d28ff/i);
    expect(Number(/height:\s*([\d.]+)em/.exec(rule)?.[1])).toBeCloseTo((390 * 0.71) / 213.74, 3);
    expect(Number(/vertical-align:\s*(-[\d.]+)em/.exec(rule)?.[1])).toBeCloseTo((-(390 - 301.86) * 0.71) / 213.74, 3);
    expect(css).toMatch(/\.masthead-title\s*\{[^}]*white-space:\s*nowrap/);
  });

  it('keeps the tagline and theme toggle', () => {
    expect(masthead).toContain('The closed off-ramp at Riverside Park and West 125th Street');
    expect(masthead).toContain('id="theme-toggle"');
  });

  it('uses a white, orange outlined display title', () => {
    expect(css).toMatch(/\.masthead-title\s*\{[^}]*color:\s*#fff/i);
    expect(css).toMatch(/\.masthead-title\s*\{[^}]*-webkit-text-stroke:/);
    expect(css).toMatch(/\.masthead-title\s*\{[^}]*paint-order:\s*stroke fill/);
  });
});
