'use client';

/**
 * A deal on the hub (dashboard version C step 4, spec 9.2): the facts on its card, and on its own screen the stepper of eight
 * stages, the facts, the three price options with Mike's pick, and the follow-ups drafted for him. Prices are proposals for
 * Mike; nothing here sends anything to a client.
 */
import * as React from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { usePickDealPrice } from '@/lib/hooks/use-hub';
import { showToast } from '@/lib/hooks/use-toast';
import { DEAL_UI } from '@/lib/hub/copy';
import type { HubDeal, HubDealCard } from '@/lib/hub/types';

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="hub-deal-fact">
      <dt className="text-sm hub-muted">{label}</dt>
      <dd className="m-0">{children}</dd>
    </div>
  );
}

function nextLine(next: HubDealCard['next']): string | null {
  return next ? `${next.text} (${next.whose})` : null;
}

/** The deal's facts on its card on the main screen and in the lists. */
export function HubDealCardFacts({ deal, client }: { deal: HubDealCard; client: string | null }) {
  return (
    <dl className="hub-deal-card-facts">
      {client && <Fact label={DEAL_UI.client}>{client}</Fact>}
      {deal.work_type && <Fact label={DEAL_UI.workType}>{deal.work_type}</Fact>}
      {deal.ask && (
        <Fact label={DEAL_UI.ask}>
          <span className="hub-deal-ask">{deal.ask}</span>
        </Fact>
      )}
      {deal.range_label && <Fact label={DEAL_UI.range}>{deal.range_label}</Fact>}
      <Fact label={DEAL_UI.price}>{deal.price_label ?? <span className="hub-muted">{DEAL_UI.priceNotSet}</span>}</Fact>
      <Fact label={DEAL_UI.stage}>{deal.stage_line}</Fact>
      <Fact label={DEAL_UI.daysInStage}>{DEAL_UI.days(deal.days_in_stage)}</Fact>
      {deal.next && <Fact label={DEAL_UI.next}>{nextLine(deal.next)}</Fact>}
    </dl>
  );
}

function Stepper({ deal }: { deal: HubDeal }) {
  return (
    <ol className="hub-stepper" aria-label={DEAL_UI.whereItIs}>
      {deal.steps.map((label, i) => {
        const n = i + 1;
        const state = n < deal.step ? 'done' : n === deal.step ? 'now' : 'todo';
        return (
          <li key={label} className="hub-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="hub-step-n" aria-hidden="true">
              {state === 'done' ? <Check /> : n}
            </span>
            <span className="hub-step-name">{label}</span>
            {state === 'now' && <span className="hub-step-now">{DEAL_UI.now}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function PriceOptions({ deal }: { deal: HubDeal }) {
  const pick = usePickDealPrice();
  const pickedId = deal.options.find((o) => o.picked)?.id ?? null;
  const [chosen, setChosen] = React.useState<string | null>(null);
  const selected = chosen ?? pickedId;
  if (deal.options.length === 0) return <p className="hub-muted">{DEAL_UI.optionsNone}</p>;
  const sel = deal.options.find((o) => o.id === selected) ?? null;
  const use = () => {
    if (!sel) return;
    pick.mutate(
      { accord_id: deal.id, option_id: sel.id },
      { onSuccess: () => { setChosen(null); showToast.success(DEAL_UI.pickedToast(sel.amount_label)); }, onError: (e) => showToast.apiError(e, DEAL_UI.useThis) },
    );
  };
  const clear = () => {
    if (!pickedId) return;
    pick.mutate(
      { accord_id: deal.id, option_id: pickedId, unpick: true },
      { onSuccess: () => { setChosen(null); showToast.success(DEAL_UI.unpickedToast); }, onError: (e) => showToast.apiError(e, DEAL_UI.unpick) },
    );
  };
  return (
    <>
      <div className="hub-price-opts" role="radiogroup" aria-label={DEAL_UI.options}>
        {deal.options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={selected === o.id}
            className="hub-price-opt"
            data-on={selected === o.id}
            data-picked={o.picked}
            onClick={() => setChosen(o.id)}
          >
            <span className="hub-po-name">
              {o.name}
              {o.picked && <Check aria-label={DEAL_UI.priceChosen} />}
            </span>
            <span className="hub-po-price">{o.amount_label}</span>
            <span className="hub-po-reason">{o.reason}</span>
            <span className="hub-po-basis">
              {DEAL_UI.basis}: {o.basis}
            </span>
          </button>
        ))}
      </div>
      <div className="hub-actions">
        <button type="button" className="hub-btn hub-btn-primary" disabled={!sel || sel.picked || pick.isPending} onClick={use}>
          {DEAL_UI.useThis}
        </button>
        {pickedId && (
          <button type="button" className="hub-btn hub-btn-quiet" disabled={pick.isPending} onClick={clear}>
            {DEAL_UI.unpick}
          </button>
        )}
        <span className="hub-muted text-sm">{sel ? DEAL_UI.noQuote : DEAL_UI.optionsHint}</span>
      </div>
    </>
  );
}

/** The deal's own screen, between the header and the items inside (6.3, 9.2). */
export function HubDealPanel({ deal }: { deal: HubDeal }) {
  return (
    <div className="hub-deal-grid">
      <div className="hub-deal-main">
        <section className="hub-section">
          <h2 className="hub-h">{DEAL_UI.whereItIs}</h2>
          <Stepper deal={deal} />
        </section>
        <section className="hub-section">
          <h2 className="hub-h">{DEAL_UI.options}</h2>
          <PriceOptions deal={deal} />
        </section>
        {deal.followups.length > 0 && (
          <section className="hub-section">
            <h2 className="hub-h">{DEAL_UI.followups}</h2>
            <ul className="hub-followups">
              {deal.followups.map((f) => (
                <li key={f.wait_id} className="hub-followup" data-state={f.state}>
                  <span>{f.label}</span>
                  {f.draft_url && (
                    <a className="hub-ext" href={f.draft_url} target="_blank" rel="noreferrer">
                      {DEAL_UI.openDraft}
                    </a>
                  )}
                  {f.state !== 'scheduled' && <span className="hub-muted text-sm">{DEAL_UI.draftOnly}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <aside className="hub-deal-facts" aria-label={DEAL_UI.facts}>
        <h2 className="hub-h">{DEAL_UI.facts}</h2>
        <dl className="hub-deal-card-facts">
          {deal.client && <Fact label={DEAL_UI.client}>{deal.client}</Fact>}
          {deal.work_type && <Fact label={DEAL_UI.workType}>{deal.work_type}</Fact>}
          {deal.ask && <Fact label={DEAL_UI.ask}>{deal.ask}</Fact>}
          {deal.range_label && <Fact label={DEAL_UI.range}>{deal.range_label}</Fact>}
          <Fact label={DEAL_UI.price}>{deal.price_label ?? <span className="hub-muted">{DEAL_UI.priceNotSet}</span>}</Fact>
          <Fact label={DEAL_UI.stage}>{deal.stage_line}</Fact>
          <Fact label={DEAL_UI.daysInStage}>{DEAL_UI.days(deal.days_in_stage)}</Fact>
          {deal.next && <Fact label={DEAL_UI.next}>{nextLine(deal.next)}</Fact>}
        </dl>
        <p>
          <Link className="hub-ext" href={deal.full_url}>
            {DEAL_UI.openFull}
          </Link>
        </p>
      </aside>
    </div>
  );
}
