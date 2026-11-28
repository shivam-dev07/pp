import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';

import { cn } from '../class-names.js';

import { IconButton } from './icon-button.js';

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** On narrow screens the dialog presents as a bottom sheet (thumb reach). */
  sheetOnMobile?: boolean;
  className?: string;
}

/**
 * Accessible modal built on Radix Dialog: focus trap, `Esc` to close, scroll lock, and a labelled
 * dialog role are handled for us. `sheetOnMobile` turns it into a bottom sheet under `sm`.
 */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  sheetOnMobile = true,
  className,
}: ModalProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-[pop-in_var(--dur-base)_var(--ease-out)]" />
        <Dialog.Content
          className={cn(
            'fixed z-50 flex flex-col gap-4 border border-border bg-surface-raised p-5 text-text shadow-lg',
            'left-1/2 top-1/2 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg',
            sheetOnMobile &&
              'max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-xl max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-h2 font-bold">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1 text-body text-text-muted">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close asChild>
              <IconButton aria-label="Close dialog" size="sm" variant="ghost">
                <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M3.3 3.3a1 1 0 0 1 1.4 0L8 6.6l3.3-3.3a1 1 0 1 1 1.4 1.4L9.4 8l3.3 3.3a1 1 0 0 1-1.4 1.4L8 9.4l-3.3 3.3a1 1 0 0 1-1.4-1.4L6.6 8 3.3 4.7a1 1 0 0 1 0-1.4Z" />
                </svg>
              </IconButton>
            </Dialog.Close>
          </div>
          {children ? <div className="text-body">{children}</div> : null}
          {footer ? <div className="flex justify-end gap-2">{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
