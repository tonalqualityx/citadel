'use client';

/**
 * Money owed to Indelible on the hub (dashboard version C step 5, spec 9.3.3): the count and total on its card, and on its own
 * screen one card per item with who, how much, how long and the reminder drafted in Mike's inbox. At day 30 on a hosted site
 * the item carries "Take the site offline": a confirm, then the payment-stop clock's own question is answered with its
 * take-offline option. The hub takes nothing offline and sends nothing to a client.
 */
import * as React from 'react';
import Link from 'next/link';
import { useHubAnswer } from '@/lib/hooks/use-hub';
import { showToast } from '@/lib/hooks/use-toast';
import { MONEY_UI } from '@/lib/hub/copy';
import type { HubMoney, HubMoneyCard, HubMoneyItem } from '@/lib/hub/types';
import { KindTile, LogoMark } from './HubMarks';

/** The facts on the Money owed card on the main screen and in its list. */
export function HubMoneyCardFacts({ money }: { money: HubMoneyCard }) {
  return (
    <div className="hub-money-card-facts">
      <p className="m-0">{MONEY_UI.cardLine(money.count, money.total_label)}</p>
      {money.day30 > 0 && <p className="m-0 text-sm font-medium">{MONEY_UI.day30}</p>}
      {money.failed.map((f) => (
        <p key={f} className="m-0 text-sm hub-muted">
          {MONEY_UI.couldNotRead(f)}
        </p>
      ))}
    </div>
  );
}

function TakeOffline({ item }: { item: HubMoneyItem }) {
  const answer = useHubAnswer();
  const [asking, setAsking] = React.useState(false);
  const d = item.day30!;
  if (!d.answer_route || !d.option_id) {
    return (
      <p className="m-0 text-sm hub-muted">
        {MONEY_UI.takeOfflineNoQuestion}{' '}
        <Link className="hub-ext" href={`/tasks/${d.task_id}`}>
          {MONEY_UI.openTask}
        </Link>
      </p>
    );
  }
  if (!asking) {
    return (
      <div className="hub-actions">
        <button type="button" className="hub-btn hub-btn-primary" onClick={() => setAsking(true)}>
          {MONEY_UI.takeOffline}
        </button>
      </div>
    );
  }
  const route = d.answer_route;
  const option = d.option_id;
  return (
    <div className="hub-money-confirm" role="group" aria-label={MONEY_UI.takeOffline}>
      <p className="m-0">{MONEY_UI.takeOfflineConfirm(item.client?.name ?? 'the client')}</p>
      <div className="hub-actions">
        <button
          type="button"
          className="hub-btn hub-btn-primary"
          disabled={answer.isPending}
          onClick={() =>
            answer.mutate(
              { answer_route: route, answer_version: d.answer_version, option_id: option },
              {
                onSuccess: () => showToast.success(MONEY_UI.takeOfflineToast),
                onError: (err) => showToast.apiError(err, MONEY_UI.takeOffline),
                onSettled: () => setAsking(false),
              },
            )
          }
        >
          {MONEY_UI.takeOfflineYes}
        </button>
        <button type="button" className="hub-btn hub-btn-quiet" onClick={() => setAsking(false)}>
          {MONEY_UI.takeOfflineNo}
        </button>
      </div>
    </div>
  );
}

function Reminder({ item }: { item: HubMoneyItem }) {
  if (item.source === 'payment_stop') return <p className="m-0 text-sm hub-muted">{MONEY_UI.noDraftNeeded}</p>;
  if (item.draft_url) {
    return (
      <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 items-baseline">
        <a className="hub-ext" href={item.draft_url} target="_blank" rel="noreferrer noopener">
          {MONEY_UI.openDraft}
        </a>
        <span className="text-sm hub-muted">{MONEY_UI.draftOnly}</span>
      </p>
    );
  }
  return <p className="m-0 text-sm hub-muted">{item.draft_for_other_amount ? MONEY_UI.draftOldAmount : MONEY_UI.noDraftYet}</p>;
}

function MoneyRow({ item }: { item: HubMoneyItem }) {
  const who = item.client?.name ?? item.what;
  return (
    <li className="hub-card hub-item" data-tint="money" data-money-key={item.key} data-day30={!!item.day30}>
      <div className="hub-card-head">
        <span className="hub-card-id">
          <KindTile kind="money" size="sm" />
          <span className="font-semibold">{who}</span>
        </span>
        {item.client && <LogoMark mark={item.mark} internal={false} />}
      </div>
      <dl className="hub-money-facts">
        <div>
          <dt className="text-sm hub-muted">{MONEY_UI.howMuch}</dt>
          <dd className="m-0 hub-money-amount">{item.amount_label}</dd>
        </div>
        <div>
          <dt className="text-sm hub-muted">{MONEY_UI.howLong}</dt>
          <dd className="m-0">
            {item.day30 ? `${MONEY_UI.day30}. ` : ''}
            {item.since_label}
            {item.days !== null && item.days > 0 ? ` (${MONEY_UI.days(item.days)})` : ''}
          </dd>
        </div>
      </dl>
      <p className="m-0 text-sm">{item.what}</p>
      <div>
        <p className="m-0 text-sm hub-muted">{MONEY_UI.reminder}</p>
        <Reminder item={item} />
      </div>
      {item.day30 && <TakeOffline item={item} />}
    </li>
  );
}

/** The Money owed screen's own part, between the header and any tasks inside (9.3.3). */
export function HubMoneyPanel({ money }: { money: HubMoney }) {
  return (
    <section className="hub-section" aria-label={MONEY_UI.total}>
      {money.total_label && (
        <p className="m-0">
          <span className="text-sm hub-muted">{MONEY_UI.total} </span>
          <span className="hub-money-amount">{money.total_label}</span>
          <span className="text-sm hub-muted"> ({MONEY_UI.count(money.items.length)})</span>
        </p>
      )}
      {money.failed.map((f) => (
        <p key={f} className="m-0 text-sm hub-muted">
          {MONEY_UI.couldNotRead(f)}
        </p>
      ))}
      {money.items.length === 0 && money.failed.length === 0 ? (
        <p className="m-0">{MONEY_UI.nothing}</p>
      ) : (
        <ul className="hub-item-cards">
          {money.items.map((i) => (
            <MoneyRow key={i.key} item={i} />
          ))}
        </ul>
      )}
    </section>
  );
}
