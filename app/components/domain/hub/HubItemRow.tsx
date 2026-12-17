'use client';

import * as React from 'react';
import { ListTodo, Mail, MessageSquare, FileText, StickyNote, type LucideIcon } from 'lucide-react';
import { useTaskPeek } from '@/lib/contexts/task-peek-context';
import { useHubAnswer } from '@/lib/hooks/use-hub';
import type { HubItem } from '@/lib/hub/types';
import { BUTTON, OPEN_THREAD, UI, minutesText, putOffText } from '@/lib/hub/copy';
import { itemTint } from '@/lib/hub/tint';
import { TintTile } from './HubMarks';
import { useHubActions } from './HubSheets';

const TYPE_ICON: Record<HubItem['type'], LucideIcon> = { task: ListTodo, question: MessageSquare, email: Mail, report: FileText, note: StickyNote };
const TYPE_LABEL: Record<HubItem['type'], string> = { task: UI.task, question: UI.question, email: UI.email, report: UI.report, note: UI.note };

/** One row inside a container (mockup `itemRow`). Everything from the client is rendered as text. */
export function HubItemRow({ item, where = false }: { item: HubItem; where?: boolean }) {
  const { openTaskPeek } = useTaskPeek();
  const { openNotNow, openWrong, selected, toggleSelected } = useHubActions();
  const answer = useHubAnswer();
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState('');
  const Icon = TYPE_ICON[item.type];
  const target = { key: item.ref, bumps: item.bumps, scope: 'item' as const };
  const isSelected = !!selected[item.ref];
  const whereText = where ? [item.client, item.project].filter(Boolean).join(' · ') : '';

  const send = (payload: { option_id?: string; text?: string }) => {
    if (!item.answer_route) return;
    answer.mutate({ answer_route: item.answer_route, answer_version: item.answer_version, ...payload });
  };

  return (
    <li className="hub-row" data-selected={isSelected} data-type={item.type} data-ref={item.ref} data-row-tint={itemTint(item)}>
      <label className="flex items-start min-h-[44px] min-w-[32px] pt-1 cursor-pointer">
        <input type="checkbox" className="h-5 w-5" aria-label={`${UI.selectRow}: ${item.title}`} checked={isSelected} onChange={(e) => toggleSelected(target, e.target.checked)} />
      </label>
      <div className="hub-row-main">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="hub-row-label">
            <TintTile icon={Icon} tint={itemTint(item)} />
            {item.ref.startsWith('site:') ? UI.site : TYPE_LABEL[item.type]}
          </span>
          {whereText && <span className="hub-row-label">{whereText}</span>}
          {item.is_new && <span className="hub-row-label">{UI.newTag}</span>}
        </div>
        {item.type === 'email' && (item.from || item.received) && (
          <p className="text-sm hub-muted">
            {item.from ? `${UI.from} ${item.from}` : ''}
            {item.from && item.received ? ' · ' : ''}
            {item.received ? `${UI.received} ${item.received}` : ''}
          </p>
        )}
        {item.type === 'task' && item.task_id ? (
          <button type="button" className="hub-linkbtn" onClick={() => openTaskPeek(item.task_id as string)}>
            {item.title}
          </button>
        ) : (
          <span className="font-semibold">{item.title}</span>
        )}
        {item.detail && item.type !== 'email' && <p className="text-sm hub-muted">{item.detail}</p>}
        {item.type === 'question' && item.answer_route && (
          item.options.length > 0 ? (
            <div className="hub-opts" role="group" aria-label={UI.answers}>
              {item.options.map((o) => (
                <button key={o.id} type="button" className="hub-btn" disabled={answer.isPending} onClick={() => send({ option_id: o.id })}>
                  {o.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <textarea className="hub-textarea" rows={2} aria-label={UI.yourAnswer} value={text} onChange={(e) => setText(e.target.value)} />
              <div>
                <button type="button" className="hub-btn hub-btn-primary" disabled={answer.isPending || !text.trim()} onClick={() => send({ text: text.trim() })}>
                  {BUTTON.answer}
                </button>
              </div>
            </div>
          )
        )}
        {item.type === 'email' && (
          <>
            <div>
              <button type="button" className="hub-btn hub-btn-quiet" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? UI.hideDetails : UI.showDetails}
              </button>
            </div>
            {open && (
              <div className="flex flex-col gap-2">
                {item.detail && <p className="text-sm">{item.detail}</p>}
                {item.thread_url && (
                  <a className="hub-ext" href={item.thread_url} target="_blank" rel="noopener noreferrer">
                    {OPEN_THREAD}
                  </a>
                )}
              </div>
            )}
          </>
        )}
        <div className="hub-foot">
          {minutesText(item.minutes) && <span className="hub-foot-item">{minutesText(item.minutes)}</span>}
          {item.date && (
            <span className="hub-foot-item" title={item.date.source}>
              {item.date.label}
            </span>
          )}
          {item.bumps >= 2 && <span className="hub-foot-item">{putOffText(item.bumps)}</span>}
          {item.draft_ready && <span className="hub-foot-item">{UI.draftReady}</span>}
        </div>
        <div className="hub-actions">
          <button type="button" className="hub-btn hub-btn-quiet" onClick={() => openNotNow([target])}>
            {BUTTON.notNow}
          </button>
          <button type="button" className="hub-btn hub-btn-quiet" onClick={() => openWrong([target])}>
            {BUTTON.wrong}
          </button>
        </div>
      </div>
    </li>
  );
}
