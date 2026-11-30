'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Modal, ModalBody, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Textarea } from '@/components/ui/textarea';
import { QUEST_SCREEN_COPY } from '@/lib/quest-board/copy';
import type { QuestLink } from '@/lib/quest-board/types';
import type { QuestTextAsk as QuestTextAskState } from './use-quest-controller';
import { isExternalHref } from './quest-screen-logic';

/**
 * The words box for a button that needs them (spec 3.17: answer a question with no options, send work back). Shared by
 * every version so the words always go to the same place. Square, like every Indelible box.
 */

const T = QUEST_SCREEN_COPY.text;

export interface QuestTextAskProps {
  ask: QuestTextAskState | null;
  onSubmit: (text: string) => void;
  onCancel: () => void;
}

export function QuestTextAsk({ ask, onSubmit, onCancel }: QuestTextAskProps) {
  return (
    <Modal open={!!ask} onOpenChange={(o) => (o ? null : onCancel())}>
      <ModalContent size="lg" className="rounded-none">
        {ask ? <TextAskForm key={`${ask.card.id}:${ask.action.id}`} ask={ask} onSubmit={onSubmit} onCancel={onCancel} /> : null}
      </ModalContent>
    </Modal>
  );
}

/** The form inside the box; keyed by the card and button, so each ask starts empty. */
function TextAskForm({ ask, onSubmit, onCancel }: { ask: QuestTextAskState; onSubmit: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const reject = ask.action.id === 'reject';
  return (
    <>
      <ModalHeader>
        <ModalTitle>{reject ? T.rejectTitle : T.answerTitle}</ModalTitle>
        <ModalDescription>{ask.card.title}</ModalDescription>
      </ModalHeader>
      <ModalBody>
        <Textarea
          autoFocus
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={T.placeholder}
          className="rounded-none"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) onSubmit(text);
          }}
        />
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" className="rounded-none" onClick={onCancel}>
          {T.cancel}
        </Button>
        <Button className="rounded-none" disabled={!text.trim()} onClick={() => onSubmit(text)}>
          {reject ? T.submitReject : T.submitAnswer}
        </Button>
      </ModalFooter>
    </>
  );
}

/** A card link: in-app paths through the router, outside addresses in a new tab. */
export function QuestLinkAnchor({ link, className, style, children }: { link: QuestLink; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  if (isExternalHref(link.href)) {
    return (
      <a href={link.href} target="_blank" rel="noopener noreferrer" className={className} style={style}>
        {children ?? link.label}
      </a>
    );
  }
  return (
    <Link href={link.href} className={className} style={style}>
      {children ?? link.label}
    </Link>
  );
}

export default QuestTextAsk;
