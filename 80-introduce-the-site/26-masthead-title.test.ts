import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = join(__dirname);
const frame = readFileSync(join(here, '25-page-frame.html'), 'utf8');
const css = readFileSync(join(here, 'style', 'site.css'), 'utf8');

describe('masthead title', () => {
  const masthead = frame.slice(frame.indexOf('<header class="masthead">'), frame.indexOf('</header>'));

  it('links the visible title home without the old logo or wording', () => {
    expect(masthead).toMatch(/<h1>\s*<a href="\/">\s*<span class="masthead-title">REIMAGINE EXIT 12N<\/span>\s*<\/a>\s*<\/h1>/);
    expect(masthead).not.toContain('exit12n-logo-lockup-transparent.svg');
    expect(masthead).not.toContain('Redesign');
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
