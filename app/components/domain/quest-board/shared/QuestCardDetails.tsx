'use client';

import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal, ModalBody, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import type { QuestAction, QuestCard, QuestEmailDetail } from '@/lib/quest-board/types';
import { cn } from '@/lib/utils/cn';
import { QuestLinkAnchor } from './QuestTextAsk';
import { cardNames, isExternalHref } from './quest-screen-logic';

/**
 * A card's details box (task c7bf76df), the way to dig deeper on any card. Mike, 2026-12-07: "many of the items have nothing
 * for me to dig deeper on" and "When there is a question like this one carries, I need a clear explanation of the options."
 *
 * It shows why the card is on the board, every link the card carries as a full row (the email thread, the card with the
 * details, the site, the preview, the project), and on a question card what the question is about, each option with what it
 * leads to, the recommended one marked with Bast's reason, and a Choose this button per option that taps the same answer as
 * the card's own button. Square, like every Indelible box.
 */

const D = QUEST_SCREEN_COPY.details;

export interface QuestCardDetailsProps {
  card: QuestCard | null;
  busy: boolean;
  onPick: (card: QuestCard, action: QuestAction) => void;
  onClose: () => void;
}

export function QuestCardDetails({ card, busy, onPick, onClose }: QuestCardDetailsProps) {
  return (
    <Modal open={!!card} onOpenChange={(o) => (o ? null : onClose())}>
      <ModalContent size="xl" className="rounded-none border-2 border-text-main">
        {card ? <DetailsBody card={card} busy={busy} onPick={onPick} onClose={onClose} /> : null}
      </ModalContent>
    </Modal>
  );
}

function DetailsBody({ card, busy, onPick, onClose }: { card: QuestCard; busy: boolean; onPick: (card: QuestCard, action: QuestAction) => void; onClose: () => void }) {
  const names = cardNames(card);
  const q = card.question;
  const answers = card.actions.filter((a) => a.id === 'answer' && a.option_id);
  const open = card.state !== 'finished' && q?.state === 'open';
  return (
    <>
      <ModalHeader className="pr-10">
        {names.length ? <p className="text-xs text-text-sub">{names.join(' · ')}</p> : null}
        <ModalTitle className="leading-snug">{card.title}</ModalTitle>
        <ModalDescription>{card.reason ?? ''}</ModalDescription>
      </ModalHeader>
      <ModalBody className="flex flex-col gap-5">
        {q?.what_it_is ? (
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wide text-text-sub">{D.whatItIs}</h3>
            <p className="mt-1 whitespace-pre-line text-sm text-text-main">{q.what_it_is}</p>
          </section>
        ) : null}

        {q && q.options.length > 0 ? (
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wide text-text-sub">{D.options}</h3>
            <ol className="mt-2 flex flex-col gap-2">
              {q.options.map((o) => {
                const action = answers.find((a) => a.option_id === o.id);
                return (
                  <li key={o.id} data-option-id={o.id} className={cn('border-2 p-3', o.recommended ? 'border-text-main bg-surface-alt' : 'border-border')}>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <p className="text-sm font-bold text-text-main">{o.label}</p>
                      {o.recommended ? <span className="bg-text-main px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-surface">{D.recommended}</span> : null}
                    </div>
                    <p className="mt-1 text-sm text-text-sub">
                      <span className="font-semibold text-text-main">{D.leadsTo}: </span>
                      {o.consequence ?? D.noConsequence}
                    </p>
                    {open && action ? (
                      <Button size="sm" className="mt-2 rounded-none" disabled={busy} onClick={() => onPick(card, action)}>
                        {D.pick}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        ) : null}

        {q?.recommend_why ? (
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wide text-text-sub">{D.why}</h3>
            <p className="mt-1 whitespace-pre-line text-sm text-text-main">{q.recommend_why}</p>
          </section>
        ) : null}

        {card.email ? <EmailSection email={card.email} /> : null}

        <section>
          <h3 className="text-xs font-bold uppercase tracking-wide text-text-sub">{D.links}</h3>
          {card.links.length ? (
            <ul className="mt-2 flex flex-col gap-1.5">
              {card.links.map((l) => (
                <li key={l.href}>
                  <QuestLinkAnchor link={l} className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-main underline underline-offset-2">
                    {l.label}
                    {isExternalHref(l.href) ? <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                  </QuestLinkAnchor>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-text-sub">{D.noLinks}</p>
          )}
        </section>
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" className="rounded-none" onClick={onClose}>
          {D.close}
        </Button>
      </ModalFooter>
    </>
  );
}

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/** An email card's own details: the subject, what each recent message says, and Bast's read, answer and draft. */
function EmailSection({ email }: { email: QuestEmailDetail }) {
  const plain = (title: string, text: string | null) =>
    text ? (
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wide text-text-sub">{title}</h4>
        <p className="mt-1 whitespace-pre-line text-sm text-text-main">{text}</p>
      </div>
    ) : null;
  return (
    <section className="flex flex-col gap-3" data-quest-email="">
      <div>
        <h3 className="text-xs font-bold uppercase tracking-wide text-text-sub">{D.email}</h3>
        <p className="mt-1 text-sm font-bold text-text-main">{D.emailFrom(email.from, email.subject)}</p>
        <ul className="mt-2 flex flex-col gap-2">
          {email.messages.map((m, i) => (
            <li key={`${m.received_at}-${i}`} className="border-2 border-border p-2 text-sm">
              <p className="text-xs text-text-sub">
                {m.from}, {DATE.format(new Date(m.received_at))}
              </p>
              <p className="mt-0.5 text-text-main">{m.gist ?? D.noGist}</p>
            </li>
          ))}
        </ul>
      </div>
      {plain(D.bastRead, email.bast_read)}
      {plain(D.suggested, email.suggested_answer)}
      {plain(D.draft, email.draft_text)}
    </section>
  );
}
