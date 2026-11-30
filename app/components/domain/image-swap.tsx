'use client';

import * as React from 'react';
import { ChevronDown, Upload, Moon, Shapes, EyeOff, RefreshCw, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { EntityImage, ENTITY_ICONS } from '@/components/ui/entity-image';
import { Modal, ModalContent, ModalHeader, ModalTitle, ModalBody } from '@/components/ui/modal';
import { Spinner } from '@/components/ui/spinner';
import { showToast } from '@/lib/hooks/use-toast';
import { useImageActions, useImageIcons, type ImageRecordType, type ImageSlot } from '@/lib/hooks/use-images';
import type { EntityImage as EntityImageData } from '@/lib/images/lookup';

/**
 * The swap control (project 976f672f; spec 3.9). Sits in the page header next to the name: the record's picture at 48 px
 * and a menu. Clients: upload a logo, upload a dark-ground logo, pick an icon, show no logo, fetch again. Sites: the same
 * without the icon. Projects (icon-only mode): pick an icon, or use the client's picture. A person's choice here is never
 * overwritten by the fetcher.
 */

interface ImageSwapProps {
  type: ImageRecordType;
  id: string;
  name: string;
  image: EntityImageData | null | undefined;
  /** The record's own light-ground logo, so the dark-ground upload is offered only when there is one. */
  hasLogo?: boolean;
  /** The record's own icon (clients and projects), shown as picked in the grid. */
  currentIcon?: string | null;
  className?: string;
}

interface MenuItem {
  key: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
  hint?: string;
}

const ACCEPT = 'image/png,image/jpeg,image/webp';

export function ImageSwap({ type, id, name, image, hasLogo = false, currentIcon = null, className }: ImageSwapProps) {
  const [open, setOpen] = React.useState(false);
  const [picking, setPicking] = React.useState(false);
  const slotRef = React.useRef<ImageSlot>('logo');
  const fileRef = React.useRef<HTMLInputElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const { upload, patch } = useImageActions(type, id);
  const busy = upload.isPending || patch.isPending;
  const iconsOnly = type === 'projects';

  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const startUpload = (slot: ImageSlot) => {
    slotRef.current = slot;
    setOpen(false);
    fileRef.current?.click();
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    upload.mutate(
      { slot: slotRef.current, file },
      {
        onSuccess: () => showToast.success(slotRef.current === 'logo' ? 'Logo uploaded' : 'Dark-ground logo uploaded'),
        onError: (err) => showToast.error(err instanceof Error ? err.message : 'The upload did not go through'),
      },
    );
  };

  const send = (body: Parameters<typeof patch.mutate>[0], done: string) => {
    setOpen(false);
    patch.mutate(body, {
      onSuccess: () => showToast.success(done),
      onError: (err) => showToast.apiError(err, 'The picture was not changed'),
    });
  };

  const items: MenuItem[] = iconsOnly
    ? [
        { key: 'icon', label: 'Pick icon', icon: Shapes },
        { key: 'use_client', label: "Use the client's picture", icon: Undo2, disabled: !currentIcon },
      ]
    : [
        { key: 'logo', label: 'Upload logo', icon: Upload },
        { key: 'logo_dark', label: 'Upload dark-ground logo', icon: Moon, disabled: !hasLogo, hint: hasLogo ? undefined : 'Upload a logo first' },
        ...(type === 'clients' ? [{ key: 'icon', label: 'Pick icon', icon: Shapes }] : []),
        { key: 'clear', label: 'Show no logo', icon: EyeOff },
        { key: 'fetch', label: 'Fetch again', icon: RefreshCw },
      ];

  const onItem = (key: string) => {
    if (key === 'logo' || key === 'logo_dark') return startUpload(key);
    if (key === 'icon') {
      setOpen(false);
      return setPicking(true);
    }
    if (key === 'use_client') return send({ clear: ['icon'] }, "Showing the client's picture");
    if (key === 'clear') return send({ clear: ['logo'] }, 'Logo removed');
    if (key === 'fetch') return send({ request_fetch: true }, 'A new fetch is queued');
  };

  return (
    <div ref={menuRef} className={cn('relative inline-flex', className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Change the picture for ${name}`}
        title="Change the picture"
        className="group inline-flex items-center gap-1 border border-transparent p-0.5 hover:border-border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        {image ? <EntityImage image={image} size={48} /> : <span className="inline-block h-12 w-12 bg-surface-alt" />}
        {busy ? <Spinner size="sm" /> : <ChevronDown className="h-4 w-4 text-text-sub opacity-60 group-hover:opacity-100" />}
      </button>

      {open && (
        <div role="menu" className="absolute left-0 top-full z-40 mt-1 min-w-[15rem] border border-border bg-surface py-1 shadow-lg">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => onItem(item.key)}
              title={item.hint}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-text-main hover:bg-surface-alt disabled:cursor-not-allowed disabled:text-text-sub disabled:hover:bg-transparent"
            >
              <item.icon className="h-4 w-4 flex-shrink-0" />
              <span>{item.label}</span>
              {item.hint && <span className="ml-auto text-xs text-text-sub">{item.hint}</span>}
            </button>
          ))}
        </div>
      )}

      <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={onFile} aria-hidden="true" tabIndex={-1} />

      {picking && (
        <IconGrid
          name={name}
          tint={image?.tint ?? '--logo-tint-1'}
          current={currentIcon}
          onClose={() => setPicking(false)}
          onPick={(icon) => {
            setPicking(false);
            send({ icon }, 'Icon changed');
          }}
        />
      )}
    </div>
  );
}

function IconGrid({ name, tint, current, onClose, onPick }: { name: string; tint: string; current: string | null; onClose: () => void; onPick: (icon: string) => void }) {
  const { data, isLoading, isError } = useImageIcons();
  return (
    <Modal open onOpenChange={(o) => !o && onClose()}>
      <ModalContent size="lg">
        <ModalHeader>
          <ModalTitle>Pick an icon for {name}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          {isLoading && <Spinner />}
          {isError && <p className="text-sm text-text-sub">The icon list could not be loaded.</p>}
          {data && (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
              {data.icons.map((choice) => {
                const Icon = ENTITY_ICONS[choice.name];
                if (!Icon) return null;
                const picked = choice.name === current;
                return (
                  <button
                    key={choice.name}
                    type="button"
                    onClick={() => onPick(choice.name)}
                    title={choice.label}
                    aria-label={choice.label}
                    aria-pressed={picked}
                    className={cn(
                      'flex aspect-square items-center justify-center border focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                      picked ? 'border-text-main' : 'border-transparent hover:border-border',
                    )}
                    style={{ background: `var(${tint})`, color: 'var(--text-primary)' }}
                  >
                    <Icon className="h-6 w-6" />
                  </button>
                );
              })}
            </div>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
