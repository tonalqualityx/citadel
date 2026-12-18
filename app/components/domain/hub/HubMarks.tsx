'use client';

import * as React from 'react';
import { CircleDot, Clock, Coins, Circle, ClipboardList, Folder, House, Layers, ListTodo, Mail, MessageSquare, OctagonAlert, Tag, TriangleAlert, User, type LucideIcon } from 'lucide-react';
import { doneText } from '@/lib/hub/copy';
import { containerTint, type HubTint } from '@/lib/hub/tint';
import type { HubKind, HubMark, HubStatus } from '@/lib/hub/types';

const KIND_ICON: Record<HubKind, LucideIcon> = {
  project: Folder,
  client: MessageSquare,
  person: User,
  item: ListTodo,
  deal: Tag,
  incident: TriangleAlert,
  money: Coins,
  admin: ClipboardList,
  emails: Mail,
  group: Layers,
};

function tileClass(size: 'sm' | 'md' | 'lg'): string {
  return `hub-tile ${size === 'sm' ? 'hub-tile-sm' : size === 'lg' ? 'hub-tile-lg' : ''}`;
}

/** One lucide icon in a square tile, tinted by its kind (lib/hub/tint.ts). */
export function KindTile({ kind, internal = false, size = 'md' }: { kind: HubKind; internal?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = kind === 'project' && internal ? House : KIND_ICON[kind];
  return (
    <span className={tileClass(size)} data-tint={containerTint(kind)} aria-hidden="true">
      <Icon />
    </span>
  );
}

/** Any icon in a square tile of the given tint: rows and New spot lines, whose kinds are item types. */
export function TintTile({ icon: Icon, tint, size = 'sm' }: { icon: LucideIcon; tint: HubTint; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={tileClass(size)} data-tint={tint} aria-hidden="true">
      <Icon />
    </span>
  );
}

const STATUS_ICON: Record<HubStatus['shape'], LucideIcon> = {
  go: CircleDot,
  wait: Clock,
  stuck: OctagonAlert,
  down: TriangleAlert,
  plain: Circle,
};

/** The status word with a shape marker, never colour alone. */
export function StatusMark({ status }: { status: HubStatus }) {
  const Icon = STATUS_ICON[status.shape];
  return (
    <span className="hub-status" data-shape={status.shape}>
      <Icon aria-hidden="true" />
      {status.word}
    </span>
  );
}

/** Whether LogoMark draws anything: a logo, or a monogram on client work. */
export function hasLogoMark(mark: HubMark, internal: boolean): boolean {
  return !!mark.logo_url || (!internal && !!mark.monogram);
}

/** The client's logo (and its dark twin), else a monogram tile; internal work shows the house icon in the head instead. */
export function LogoMark({ mark, internal }: { mark: HubMark; internal: boolean }) {
  if (mark.logo_url) {
    return (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mark.logo_url} alt="" className="hub-card-logo hub-logo-light" data-has-dark={mark.logo_dark_url ? 'true' : 'false'} />
        {mark.logo_dark_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mark.logo_dark_url} alt="" className="hub-card-logo hub-logo-dark" />
        )}
      </>
    );
  }
  if (!internal && mark.monogram) {
    return (
      <span className="hub-card-mono" aria-hidden="true">
        {mark.monogram}
      </span>
    );
  }
  return null;
}

export function Meter({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <span className="hub-meter">
      <span className="hub-meter-bar" aria-hidden="true">
        <span className="hub-meter-fill" style={{ width: `${pct}%` }} />
      </span>
      <span>{doneText(done, total)}</span>
    </span>
  );
}
