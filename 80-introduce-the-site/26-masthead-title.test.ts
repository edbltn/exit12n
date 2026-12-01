// The masthead shows "Redesign Exit 12N", the name of the original Nov 4 event, beside the campaign logo (Eric, Slack ts
// 1795625283.950919 on Nov 25 and ts 1796143004.816899 on Dec 1). The page frame is shared by every front-page page.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = join(__dirname);
const frame = readFileSync(join(here, '25-page-frame.html'), 'utf8');
const css = readFileSync(join(here, 'style', 'site.css'), 'utf8');

describe('masthead title', () => {
  const masthead = frame.slice(frame.indexOf('<header class="masthead">'), frame.indexOf('</header>'));

  it('shows the title as visible text in the h1, beside the campaign logo', () => {
    expect(masthead).toContain('exit12n-logo-lockup-transparent.svg');
    expect(masthead).toMatch(/<h1>[\s\S]*<span class="masthead-title">Redesign Exit 12N<\/span>[\s\S]*<\/h1>/);
    expect(masthead).not.toContain('<span class="visually-hidden">Exit 12N</span>');
  });

  it('keeps the tagline and changes nothing else in the masthead', () => {
    expect(masthead).toContain('The closed off-ramp at Riverside Park and West 125th Street');
    expect(masthead).toContain('id="theme-toggle"');
  });

  it('styles the title in the event look', () => {
    expect(css).toMatch(/\.masthead-title\s*\{[^}]*color:\s*var\(--sienna-deep\)/);
  });
});
