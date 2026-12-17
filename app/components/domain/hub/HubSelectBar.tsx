'use client';

import * as React from 'react';
import { BUTTON, selectedBar } from '@/lib/hub/copy';
import { useHubActions } from './HubSheets';

/** "<n> selected. Not now. This shouldn't be here. Clear." Shows only while rows are ticked. */
export function HubSelectBar() {
  const { selected, openNotNow, openWrong, clearSelected } = useHubActions();
  const targets = Object.values(selected);
  if (!targets.length) return null;
  return (
    <div className="hub-selbar" role="region" aria-label="Selected items">
      <span className="font-medium">{selectedBar(targets.length)}</span>
      <button type="button" className="hub-btn hub-btn-primary" style={{ background: 'var(--accent)', color: '#fff' }} onClick={() => openNotNow(targets)}>
        {BUTTON.notNow}
      </button>
      <button type="button" className="hub-btn" onClick={() => openWrong(targets)}>
        {BUTTON.wrong}
      </button>
      <button type="button" className="hub-btn hub-btn-quiet" onClick={clearSelected}>
        {BUTTON.clear}
      </button>
    </div>
  );
}
