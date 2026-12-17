/**
 * The summary under a task on the hub (task 848fd9ab): the card's What's wanted as plain sentences, never a link's address, a piece of one
 * or a key-link code, never a label such as Finalized by, Why it matters or Plan tab. Fixtures are the two ThermalNetics cards from Mike's
 * my-work screen of 2026-12-17, with a made-up code in place of the real one.
 */
import { describe, it, expect } from 'vitest';
import { itemSummary, plainSentences } from '../summary';
import { markdownToBlockNote } from '@/lib/api/blocknote';

const FAKE_CODE = 'Zq7xR2mK9vB4nW1pL6tY3sD8fH5jC0aG_eU-iO7kQ2rT9yX4wV1bN6mE3zA8sF5h'.slice(0, 64);
const DROP_URL = `https://citadel.becomeindelible.com/api/secret-drop-links/c9b469c4-d9d2-48e4-9314-45b4565d8ee0.${FAKE_CODE}`;
const PLAN_URL = 'https://citadel.becomeindelible.com/projects/226b9dd6-10ca-4ae9-81eb-76fbf67efab7';

let n = 0;
const text = (t: string) => ({ type: 'text', text: t, styles: {} });
const link = (href: string, label = href) => ({ type: 'link', href, content: [text(label)] });
const block = (type: string, ...content: unknown[]) => ({ id: `b${n++}`, type, props: { textColor: 'default', textAlignment: 'left', backgroundColor: 'default' }, content, children: [] });
const para = (...content: unknown[]) => block('paragraph', ...content);
const bullet = (...content: unknown[]) => block('bulletListItem', ...content);

// "ThermalNetics staging: install the Gravity Forms Turnstile add-on and give Bast a WordPress login key"
const turnstileCard = [
  para(text('Install the Gravity Forms Turnstile add-on on staging and drop an application password for the staging admin so Bast can enter the Turnstile keys.')),
  para(text('Ask (verbatim):')),
  bullet(text('"Create the Turnstile widget and put both keys in Gravity Forms on staging."')),
  para(text('Source: '), link('https://citadel.becomeindelible.com/tasks/69148d3a-35e0-4cf6-a2ed-25646d2461f4')),
  para(text('Secret drop link for WordPress application password, user mike, thermalnetics.tempurl.host: '), link(DROP_URL), text(" (one use, expires in 24 hours; it goes straight into Bast's key store)")),
  para(text('Finalized by: '), text('nothing; done is done.')),
];

// "Put the Stripe keys on staging"
const stripeCard = [
  para(text(`Plan: ${PLAN_URL} (Plan tab).`)),
  para(text("What's wanted: the Stripe keys the payment form needs.")),
  para(text("Why it matters: the client's payment credentials are yours to handle. Mike, Nov 13: 'The stripe registration will be set up through gravity forms.'")),
  para(text('Where to look: staging wp-admin, Forms > Settings. Out of scope: e-commerce, parts app, live inventory.')),
  para(text('Related skill: none')),
  para(text('Source: SOW v1.1 (Oct 12, 2026) and Build Brief v1.1, Nerd Herd thread; the released plan on card 120bc2d8.')),
  para(text("Done when: ThermalNetics' Stripe keys are in Gravity Forms Stripe on staging (test mode first); no key is pasted into a task or a file.")),
];

const NO_LABELS = /Finalized by|Why it matters|Plan tab|Done when|Source:|Ask \(verbatim/;

function clean(s: string | null) {
  expect(s).not.toBeNull();
  expect(s).not.toContain(FAKE_CODE.slice(0, 16));
  expect(s).not.toMatch(/https?:|www\.|\.com\/|\/projects\/|\/tasks\/|secret-drop/i);
  expect(s).not.toMatch(NO_LABELS);
  return s as string;
}

describe('hub item summary', () => {
  it("the Stripe card shows its What's wanted line, not the cut Plan link", () => {
    const s = clean(itemSummary(JSON.stringify(stripeCard)));
    expect(s).toBe('The Stripe keys the payment form needs.');
  });

  it('the Turnstile card shows its opening sentence, never the key-link code or its boilerplate', () => {
    const s = clean(itemSummary(JSON.stringify(turnstileCard)));
    expect(s).toBe('Install the Gravity Forms Turnstile add-on on staging and drop an application password for the staging admin so Bast can enter the Turnstile keys.');
    expect(s).not.toMatch(/one use|expires in 24 hours|key store/);
  });

  it('a description already parsed gives the same summary', () => {
    expect(itemSummary(stripeCard)).toBe('The Stripe keys the payment form needs.');
  });

  it("a card whose only text is labelled lines shows the first label that says what it is about, never Plan or Finalized by", () => {
    const s = clean(itemSummary(JSON.stringify([para(text(`Plan: ${PLAN_URL} (Plan tab).`)), para(text('Context: the staging site needs the payment form wired.')), para(text('Finalized by: nothing; done is done.'))])));
    expect(s).toBe('The staging site needs the payment form wired.');
  });

  it("What's wanted with its points as bullets reads as sentences", () => {
    const s = clean(itemSummary(JSON.stringify([para(text("What's wanted:")), bullet(text('a login for the staging admin')), bullet(text('the Turnstile keys'))])));
    expect(s).toBe('A login for the staging admin. The Turnstile keys.');
  });

  it('a link inside the text shows as its label, or not at all when the label is its address', () => {
    const s = clean(itemSummary(JSON.stringify([para(text('Review the '), link(PLAN_URL, 'plan'), text(' and the draft at '), link(PLAN_URL), text('.'))])));
    expect(s).toBe('Review the plan and the draft.');
  });

  it('a plain text description drops markdown links, bare addresses and codes', () => {
    const s = clean(itemSummary(`Approve the homepage copy in [the doc](${PLAN_URL}). Key: ${FAKE_CODE}\nFinalized by: nothing.`));
    expect(s).toBe('Approve the homepage copy in the doc.');
  });

  it('keeps one or two sentences', () => {
    const s = itemSummary('First thing. Second thing. Third thing.');
    expect(s).toBe('First thing. Second thing.');
  });

  it('nothing usable gives null', () => {
    expect(itemSummary(null)).toBeNull();
    expect(itemSummary(JSON.stringify([para(text('Finalized by: nothing; done is done.'))]))).toBeNull();
    expect(itemSummary(JSON.stringify([para(link(DROP_URL))]))).toBeNull();
  });

  it('plainSentences removes a bare host path and a "(Plan tab)" after a link', () => {
    expect(plainSentences(`See ${PLAN_URL} (Plan tab) for the order.`)).toBe('See for the order.');
    expect(plainSentences('Open citadel.becomeindelible.com/projects/226b9dd6 now.')).toBe('Open now.');
  });
});

describe('hub item summary, labels on one line', () => {
  it("finds What's wanted after a Plan link on the same line and stops at the next label", () => {
    const s = clean(itemSummary(JSON.stringify([para(text(`Plan: ${PLAN_URL} (Plan tab). What's wanted: the first push of the local build to staging. Why it matters: launch is close.`)), para(text('Finalized by: nothing; done is done.'))])));
    expect(s).toBe('The first push of the local build to staging.');
  });

  it('an Ask label with a bracket inside its bracket still ends the opening prose', () => {
    const s = clean(itemSummary(JSON.stringify([para(text('The URL map sheet has no Source column.')), para(text('Ask (verbatim, Mike, front session chat, 2026-11-25 (relayed on task 9660931e)):')), bullet(text('"On the sitemap we send Kue we need to identify where the pages are coming from."'))])));
    expect(s).toBe('The URL map sheet has no Source column.');
  });
});

describe('hub item summary, links in the middle of a sentence', () => {
  it('a bracket holding only a link goes, and a word left pointing at nothing goes with the link', () => {
    const s = clean(itemSummary(`What's wanted: the second push. It carries the changes from Mike's audit ${PLAN_URL} (applied on ${PLAN_URL}). The definitions come from the decks loaded on ${PLAN_URL}.`));
    expect(s).toBe("The second push. It carries the changes from Mike's audit.");
    expect(itemSummary(`Use the copy decks loaded on ${PLAN_URL}.`)).toBe('Use the copy decks loaded.');
  });
});

describe('hub item summary, ordinary cards (second check, round 1)', () => {
  const md = (s: string) => itemSummary(JSON.stringify(markdownToBlockNote(s)));

  it('keeps short words that end an instruction when no address was taken out', () => {
    expect(itemSummary("What's wanted: Log in.")).toBe('Log in.');
    expect(itemSummary("What's wanted: Turn the staging form on.")).toBe('Turn the staging form on.');
    expect(md('Sign in to staging and turn the form on.')).toBe('Sign in to staging and turn the form on.');
  });

  it('a link whose visible words are a bare domain or a relative path shows not at all', () => {
    expect(md('Review [example.com](https://example.com).')).toBe('Review.');
    expect(md('Review [/projects/123](/projects/123).')).toBe('Review.');
    expect(itemSummary(JSON.stringify([para(text('Review '), link('https://example.com', 'example.com'), text(' and '), link('/projects/123', '/projects/123'), text(' today.'))]))).toBe('Review and today.');
    expect(md('Review [the plan](/projects/123).')).toBe('Review the plan.');
  });

  it('card labels on lines that Markdown joined into one paragraph still end the summary', () => {
    expect(md('Approve the draft.\nFinalized by: nothing; done is done.')).toBe('Approve the draft.');
    expect(md('Approve the draft.\nResources: the plan.')).toBe('Approve the draft.');
    expect(md("What's wanted: approve the draft.\nWhy it matters: launch is close.")).toBe('Approve the draft.');
  });

  it("What's wanted as a list keeps two points, each a sentence", () => {
    expect(md("What's wanted:\n- review the form\n- approve the copy\n- check the layout")).toBe('Review the form. Approve the copy.');
  });
});
