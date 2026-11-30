// An area's public-plan examples stay in view on first open, with real API voting.
import { DATA_ROOT } from './13-know-the-build';
import type { App } from './05-keep-the-app-state';
import type { DrawTools } from '@draw-proposals/00-draw-proposals';
import type { Submission } from '@vote-on-proposals/20-describe-a-submission';

export interface PublicPlanPresentation { source: string; title: string; limitations: string; provenance?: string }
export const INITIAL_FRAMING = 'Residents propose and vote directly on the map. The proposals shown are examples from the project’s public plan; no votes have been cast yet.';

export function exampleVotes(rows: readonly Submission[]): { up: number; down: number } {
  return { up: rows.flatMap(s => s.votes).filter(v => v.dir === 1).length, down: rows.flatMap(s => s.votes).filter(v => v.dir === -1).length };
}

export function showPublicExamples(app: App, plan: PublicPlanPresentation | null, tools: DrawTools): void {
  if (!plan) return;
  document.body.dataset.publicExamples = '';
  app.setShowAll(true); // zero-vote examples are visible, including before the top map has support
  const header = document.createElement('header');
  header.id = 'public-plan-intro';
  const framing = document.createElement('p');
  const context = document.createElement('p');
  context.textContent = plan.title + ' · Independent prototype · ';
  const source = document.createElement('a');
  source.href = plan.source; source.textContent = 'City public plan'; source.target = '_blank'; source.rel = 'noopener noreferrer';
  context.append(source);
  if (plan.provenance) {
    const data = document.createElement('a');
    data.href = DATA_ROOT + plan.provenance; data.textContent = 'Map data and assumptions';
    data.target = '_blank'; data.rel = 'noopener noreferrer'; context.append(' · ', data);
  }
  const limits = document.createElement('p');
  limits.className = 'ground-limits';
  limits.textContent = plan.limitations;
  header.append(framing, context, limits); document.body.append(header);
  const size = () => {
    document.body.style.setProperty('--public-intro-height', `${header.offsetHeight}px`);
    window.dispatchEvent(new Event('resize')); // shared panel placement follows the shifted toolbar
  };
  new ResizeObserver(size).observe(header); size();
  const list = document.createElement('section'); list.id = 'public-plan-examples'; list.setAttribute('aria-label', 'Example proposals and voting');
  document.body.append(list);
  const render = () => {
    const rows = app.state.submissions.filter(s => s.authorId === 'public-plan-example');
    tools.showPublicExamples(rows.map(row => row.id));
    const totals = exampleVotes(app.state.submissions);
    framing.textContent = totals.up + totals.down === 0 ? INITIAL_FRAMING : 'Residents propose and vote directly on the map. The starting proposals are examples from the project’s public plan; vote counts now include visitor votes.';
    list.replaceChildren();
    const lead = document.createElement('p'); lead.textContent = 'Examples from the public plan · Vote for or against'; list.append(lead);
    for (const row of rows) {
      const line = document.createElement('div'); line.className = 'public-example'; line.dataset.exampleId = row.id;
      const title = document.createElement('button'); title.className = 'example-name'; title.textContent = row.label ?? row.typeId;
      title.onclick = () => tools.select(row.id);
      const votes = exampleVotes([row]);
      const tally = document.createElement('span'); tally.textContent = `${votes.up} for, ${votes.down} against`; tally.setAttribute('aria-live', 'polite');
      const citation = document.createElement('a'); citation.href = plan.source; citation.textContent = 'Source'; citation.title = row.note ?? 'City public plan'; citation.target = '_blank'; citation.rel = 'noopener noreferrer';
      line.append(title, tally);
      for (const [dir, label] of [[1, 'For'], [-1, 'Against']] as const) {
        const button = document.createElement('button'); button.textContent = label;
        button.setAttribute('aria-label', `${label}: ${row.label ?? row.typeId}`);
        const mine = row.votes.find(v => v.voterId === app.state.me?.countingId);
        button.setAttribute('aria-pressed', String(mine?.dir === dir));
        button.onclick = async () => {
          button.disabled = true;
          try { await tools.voteOn(row.id, mine?.dir === dir ? 0 : dir); }
          catch (error) { app.report(error, 'Saving your vote'); }
          finally { button.disabled = false; }
        };
        line.append(button);
      }
      line.append(citation); list.append(line);
    }
    list.hidden = app.state.selectedSubmissionId !== null || app.state.menu !== null;
  };
  app.on('submissions', render); app.on('submission-selected', render); app.on('menu', render); render();
}
