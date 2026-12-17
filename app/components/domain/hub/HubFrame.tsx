'use client';

import * as React from 'react';
import Link from 'next/link';
import { TaskPeekProvider } from '@/lib/contexts/task-peek-context';
import { Spinner } from '@/components/ui/spinner';
import { UI } from '@/lib/hub/copy';
import { HubActionsProvider } from './HubSheets';
import { HubSelectBar } from './HubSelectBar';
import './hub-tokens.css';

/** The wrapper every hub screen sits in: the task peek, the Not now and Wrong sheets, the select bar and the toast. */
export function HubFrame({ timezone, children }: { timezone?: string; children: React.ReactNode }) {
  return (
    <TaskPeekProvider>
      <HubActionsProvider timezone={timezone}>
        <div data-hub="" data-testid="hub-frame">
          {children}
          <HubSelectBar />
        </div>
      </HubActionsProvider>
    </TaskPeekProvider>
  );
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
