'use client';

/**
 * The hub's actions: one provider that owns the ticked rows, the Not now sheet, the Wrong sheet and the small toast with Undo.
 * Cards and rows call useHubActions(); outside a provider the calls do nothing (so a card renders alone in a test).
 * A sheet is a bottom sheet on a phone and a centred dialog on desktop (hub-tokens.css). Square corners, no stripe.
 */

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useHubNotNow, useHubUndo, useHubWrong } from '@/lib/hooks/use-hub';
import type { NotNowReason, WrongReason } from '@/lib/hub/types';
import { BUTTON, NOT_NOW_REASONS, SHEET, UNDONE_TOAST, WRONG_REASONS, WRONG_TOAST, notNowToast } from '@/lib/hub/copy';
import './hub-tokens.css';

export interface HubTarget {
  key: string;
  bumps: number;
  /** 'new' for a New spot row, 'item' for a row inside a card, absent for a whole card. */
  scope?: 'item' | 'new';
}

interface ToastState {
  id: number;
  message: string;
  undo: (() => void) | null;
}

interface HubActionsValue {
  openNotNow: (targets: HubTarget[]) => void;
  openWrong: (targets: HubTarget[]) => void;
  selected: Record<string, HubTarget>;
  toggleSelected: (target: HubTarget, on: boolean) => void;
  clearSelected: () => void;
}

const noop = () => {};
const NO_ACTIONS: HubActionsValue = { openNotNow: noop, openWrong: noop, selected: {}, toggleSelected: noop, clearSelected: noop };
const HubActionsContext = React.createContext<HubActionsValue>(NO_ACTIONS);

export function useHubActions(): HubActionsValue {
  return React.useContext(HubActionsContext);
}

const TOAST_MS = 9000;

export function HubActionsProvider({ timezone, children }: { timezone?: string; children: React.ReactNode }) {
  const tz = timezone ?? (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');
  const notNow = useHubNotNow();
  const wrong = useHubWrong();
  const undo = useHubUndo();
  const [selected, setSelected] = React.useState<Record<string, HubTarget>>({});
  const [sheet, setSheet] = React.useState<{ kind: 'notNow' | 'wrong'; targets: HubTarget[] } | null>(null);
  const [toast, setToast] = React.useState<ToastState | null>(null);
  const toastId = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = React.useCallback((message: string, onUndo: (() => void) | null) => {
    if (timer.current) clearTimeout(timer.current);
    toastId.current += 1;
    setToast({ id: toastId.current, message, undo: onUndo });
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const runUndo = React.useCallback(
    (eventIds: string[]) => {
      setToast(null);
      undo.mutate({ event_ids: eventIds }, { onSuccess: () => showToast(UNDONE_TOAST, null) });
    },
    [undo, showToast],
  );

  const forget = (targets: HubTarget[]) =>
    setSelected((prev) => {
      const next = { ...prev };
      targets.forEach((t) => delete next[t.key]);
      return next;
    });

  const confirmNotNow = (targets: HubTarget[], reasons: NotNowReason[], note: string) => {
    setSheet(null);
    notNow.mutate(
      { keys: targets.map((t) => t.key), scope: targets[0]?.scope, reasons, note: note.trim() || undefined },
      {
        onSuccess: (res) => {
          forget(targets);
          showToast(notNowToast(res.results, tz), res.event_ids.length ? () => runUndo(res.event_ids) : null);
        },
      },
    );
  };

  const confirmWrong = (targets: HubTarget[], reason: WrongReason, note: string) => {
    setSheet(null);
    wrong.mutate(
      { keys: targets.map((t) => t.key), reason, note: note.trim() || undefined },
      {
        onSuccess: (res) => {
          forget(targets);
          showToast(WRONG_TOAST, res.event_ids.length ? () => runUndo(res.event_ids) : null);
        },
      },
    );
  };

  const value = React.useMemo<HubActionsValue>(
    () => ({
      openNotNow: (targets) => targets.length && setSheet({ kind: 'notNow', targets }),
      openWrong: (targets) => targets.length && setSheet({ kind: 'wrong', targets }),
      selected,
      toggleSelected: (target, on) =>
        setSelected((prev) => {
          const next = { ...prev };
          if (on) next[target.key] = target;
          else delete next[target.key];
          return next;
        }),
      clearSelected: () => setSelected({}),
    }),
    [selected],
  );

  return (
    <HubActionsContext.Provider value={value}>
      {children}
      {sheet?.kind === 'notNow' && <NotNowSheet targets={sheet.targets} onConfirm={confirmNotNow} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'wrong' && <WrongSheet targets={sheet.targets} onConfirm={confirmWrong} onClose={() => setSheet(null)} />}
      <div aria-live="polite" role="status">
        {toast && (
          <div className="hub-toast" key={toast.id}>
            <span>{toast.message}</span>
            {toast.undo && (
              <button type="button" className="hub-chip" onClick={toast.undo}>
                {BUTTON.undo}
              </button>
            )}
          </div>
        )}
      </div>
    </HubActionsContext.Provider>
  );
}

function SheetFrame({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="hub-sheet-overlay" />
        <DialogPrimitive.Content className="hub-sheet" aria-describedby={undefined} data-hub-sheet>
          <DialogPrimitive.Title className="text-lg font-semibold mb-2">{title}</DialogPrimitive.Title>
          <div className="flex flex-col gap-3">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Chip({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" className="hub-chip" aria-pressed={on} onClick={onClick}>
      {label}
    </button>
  );
}

const sheetButton = 'inline-flex items-center justify-center min-h-[44px] px-4 border rounded-none text-sm';

function NotNowSheet({ targets, onConfirm, onClose }: { targets: HubTarget[]; onConfirm: (t: HubTarget[], r: NotNowReason[], note: string) => void; onClose: () => void }) {
  const [reasons, setReasons] = React.useState<NotNowReason[]>([]);
  const [note, setNote] = React.useState('');
  const twice = targets.some((t) => t.bumps >= 2);
  const toggle = (id: NotNowReason) => setReasons((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));
  return (
    <SheetFrame title={SHEET.notNowTitle} onClose={onClose}>
      <p className="text-sm text-text-sub">{SHEET.notNowReturn}</p>
      {twice && <p className="text-sm font-medium">{SHEET.putOffTwice}</p>}
      <p className="text-sm">{SHEET.notNowLead}</p>
      <div className="hub-chips" role="group" aria-label={SHEET.notNowLead}>
        {NOT_NOW_REASONS.map((r) => (
          <Chip key={r.id} on={reasons.includes(r.id)} onClick={() => toggle(r.id)} label={r.label} />
        ))}
      </div>
      <label className="text-sm flex flex-col gap-1">
        {SHEET.noteLabel}
        <textarea className="hub-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${sheetButton} bg-primary text-white border-primary`} onClick={() => onConfirm(targets, reasons, note)}>
          {BUTTON.notNow}
        </button>
        <button type="button" className={`${sheetButton} border-border`} onClick={onClose}>
          {BUTTON.cancel}
        </button>
      </div>
    </SheetFrame>
  );
}

function WrongSheet({ targets, onConfirm, onClose }: { targets: HubTarget[]; onConfirm: (t: HubTarget[], r: WrongReason, note: string) => void; onClose: () => void }) {
  const [reason, setReason] = React.useState<WrongReason | null>(null);
  const [note, setNote] = React.useState('');
  return (
    <SheetFrame title={SHEET.wrongTitle} onClose={onClose}>
      <p className="text-sm">{SHEET.wrongLead}</p>
      <div className="hub-chips" role="radiogroup" aria-label={SHEET.wrongLead}>
        {WRONG_REASONS.map((r) => (
          <Chip key={r.id} on={reason === r.id} onClick={() => setReason(r.id)} label={r.label} />
        ))}
      </div>
      <label className="text-sm flex flex-col gap-1">
        {SHEET.noteLabel}
        <textarea className="hub-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!reason} className={`${sheetButton} bg-primary text-white border-primary disabled:opacity-50`} onClick={() => reason && onConfirm(targets, reason, note)}>
          {BUTTON.remove}
        </button>
        <button type="button" className={`${sheetButton} border-border`} onClick={onClose}>
          {BUTTON.cancel}
        </button>
      </div>
    </SheetFrame>
  );
}
