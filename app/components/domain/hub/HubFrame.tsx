'use client';

import * as React from 'react';
import Link from 'next/link';
import { TaskPeekProvider } from '@/lib/contexts/task-peek-context';
import { Spinner } from '@/components/ui/spinner';
import { UI } from '@/lib/hub/copy';
import { BUTTON } from '@/lib/hub/copy';
import { Button } from '@/components/ui/button';
import { HubActionsProvider, useHubActions } from './HubSheets';
import { HubSelectBar } from './HubSelectBar';
import './hub-tokens.css';

/** The wrapper every hub screen sits in: the task peek, the Not now and Wrong sheets, the select bar and the toast. */
export function HubFrame({ timezone, children }: { timezone?: string; children: React.ReactNode }) {
  return (
    <HubActionsProvider timezone={timezone}>
      <HubPeek>
        <div data-hub="" data-testid="hub-frame">
          {children}
          <HubSelectBar />
        </div>
      </HubPeek>
    </HubActionsProvider>
  );
}

/** The task peek with the hub's Not now in it (spec 7.1: one button everywhere, the peek included). */
function HubPeek({ children }: { children: React.ReactNode }) {
  const { openNotNow } = useHubActions();
  const peekActions = React.useCallback(
    (taskId: string, close: () => void) => (
      <Button
        variant="secondary"
        size="sm"
        className="rounded-none"
        onClick={() => {
          close();
          openNotNow([{ key: `task:${taskId}`, bumps: 0 }]);
        }}
      >
        {BUTTON.notNow}
      </Button>
    ),
    [openNotNow]
  );
  return <TaskPeekProvider peekActions={peekActions}>{children}</TaskPeekProvider>;
}

export function HubLoading() {
  return (
    <div className="flex items-center justify-center min-h-[40vh]" role="status" aria-label={UI.loading}>
      <Spinner size="lg" />
    </div>
  );
}

export function HubLoadError({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 p-4 border border-border" role="alert">
      <p>{UI.couldNotLoad}</p>
      {onRetry && (
        <button type="button" className="hub-btn" onClick={onRetry}>
          {UI.tryAgain}
        </button>
      )}
    </div>
  );
}

export function BackLink({ label }: { label: string }) {
  return (
    <Link href="/hub" className="hub-ext text-sm inline-flex items-center min-h-[44px]">
      {label}
    </Link>
  );
}
