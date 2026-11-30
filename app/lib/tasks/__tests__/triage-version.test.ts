/**
 * The release version covers the card's text (task b6ba58b0): an edit to the title, the description (what's wanted, why, done-when) or a
 * checklist line moves it, so a yes given to the card before the edit no longer releases it. A checklist tick, a tag or a comment does not.
 */
import { describe, it, expect } from 'vitest';
import { cardTextHash, releaseVersion, type ReleaseVersionInput } from '../triage-version';

const desc = (why: string) =>
  JSON.stringify([
    { id: 'a1b2c3d4-0000-4000-8000-000000000001', type: 'paragraph', props: { textColor: 'default' }, content: [{ type: 'text', text: "What's wanted: a test card.", styles: {} }], children: [] },
    { id: 'a1b2c3d4-0000-4000-8000-000000000002', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Why it matters: ', styles: { bold: true } }, { type: 'text', text: why, styles: {} }], children: [] },
  ]);
const req = (text: string, completed = false) => ({ id: 'r1', type: 'item', text, completed, completed_at: completed ? '2026-11-29T00:00:00Z' : null, completed_by: null, sort_order: 0 });
const card = { title: 'Idea', description: desc('It lets the test release the card.'), requirements: [req('Do the thing')] };
const base: Omit<ReleaseVersionInput, 'text_hash'> = { kind: 'task', assignee_id: null, project_id: null, project_status: null, site_id: null, client_id: null, triage_rev: 3, questions: [] };
const version = (c: Parameters<typeof cardTextHash>[0]) => releaseVersion({ ...base, text_hash: cardTextHash(c) });

describe('cardTextHash in the release version', () => {
  it('moves on a title edit, a why edit, a what edit and a checklist line edit or addition', () => {
    const v = version(card);
    expect(version({ ...card, title: 'Idea, renamed' })).not.toBe(v);
    expect(version({ ...card, description: desc('It lets the test release the card today.') })).not.toBe(v);
    expect(version({ ...card, description: card.description.replace('a test card.', 'a different card.') })).not.toBe(v);
    expect(version({ ...card, requirements: [req('Do the other thing')] })).not.toBe(v);
    expect(version({ ...card, requirements: [req('Do the thing'), { ...req('And one more'), id: 'r2', sort_order: 1 }] })).not.toBe(v);
  });
  it('does not move on a checklist tick, new block ids, surrounding white space in the title, or a re-save of the same text', () => {
    const v = version(card);
    expect(version({ ...card, requirements: [req('Do the thing', true)] })).toBe(v);
    expect(version({ ...card, description: card.description.replace(/a1b2c3d4-0000-4000-8000-00000000000/g, 'feedbeef-0000-4000-8000-00000000000') })).toBe(v);
    expect(version({ ...card, title: '  Idea ' })).toBe(v);
    expect(version({ ...card, description: JSON.stringify(JSON.parse(card.description)) })).toBe(v);
  });
  it('moves when a date, a time or a uuid typed in the card text changes, in a plain or a formatted span', () => {
    const at = (when: string) =>
      JSON.stringify([{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Done when: launched at ', styles: {} }, { type: 'text', text: when, styles: { bold: true } }], children: [] }]);
    const a = cardTextHash({ title: 'T', description: at('2026-12-01T09:00:00Z'), requirements: [] });
    expect(cardTextHash({ title: 'T', description: at('2026-12-02T09:00:00Z'), requirements: [] })).not.toBe(a);
    expect(cardTextHash({ title: 'T', description: at('2026-12-01'), requirements: [] })).not.toBe(a);
    expect(cardTextHash({ title: 'T', description: at('11111111-1111-4111-8111-111111111111'), requirements: [] })).not.toBe(cardTextHash({ title: 'T', description: at('22222222-2222-4222-8222-222222222222'), requirements: [] }));
  });
  it('reads checklist sections (title and items) and a null description', () => {
    const sect = { id: 's1', type: 'section', title: 'Phase one', sort_order: 0, items: [req('Inside')] };
    const h = cardTextHash({ title: 'T', description: null, requirements: [sect] });
    expect(h).toHaveLength(32);
    expect(cardTextHash({ title: 'T', description: null, requirements: [{ ...sect, title: 'Phase two' }] })).not.toBe(h);
    expect(cardTextHash({ title: 'T', description: null, requirements: [{ ...sect, items: [req('Inside, changed')] }] })).not.toBe(h);
    expect(cardTextHash({ title: 'T', description: null, requirements: null })).toBe(cardTextHash({ title: 'T', description: undefined, requirements: [] }));
  });
  it('a tag or a comment is not part of the card text (they are not inputs at all)', () => {
    expect(Object.keys({ ...base, text_hash: '' }).sort()).toEqual(['assignee_id', 'client_id', 'kind', 'project_id', 'project_status', 'questions', 'site_id', 'text_hash', 'triage_rev']);
  });
});
