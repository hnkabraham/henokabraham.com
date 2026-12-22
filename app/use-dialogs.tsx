'use client';
import { useEffect, useRef, useState, type ComponentProps } from 'react';

// The dialogs and the library behind them are a third of what the page's own
// script would otherwise be, and nothing needs them until a button is
// pressed. They come in a chunk of their own, in an idle moment once the
// visitor starts to move, so a press finds them there; one that comes sooner
// opens its dialog when they arrive.
type Dialogs = typeof import('./dialogs');
let loaded: Dialogs | null = null;
let loading: Promise<Dialogs> | null = null;

function load() {
  loading ??= import('./dialogs').then(
    (dialogs) => (loaded = dialogs),
    (error: unknown) => {
      // The next press asks again.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Fetches the dialogs after the visitor's first scroll, move or key. */
export function useDialogPreload() {
  useEffect(() => {
    const events = ['scroll', 'pointermove', 'pointerdown', 'keydown'] as const;
    const controller = new AbortController();
    const start = () => {
      controller.abort();
      const fetchNow = () => void load().catch(() => {});
      if (typeof requestIdleCallback === 'function')
        requestIdleCallback(fetchNow, { timeout: 2000 });
      else setTimeout(fetchNow, 300);
    };
    for (const event of events)
      addEventListener(event, start, {
        passive: true,
        signal: controller.signal,
      });
    return () => controller.abort();
  }, []);
}

/**
 * The dialogs, once one has been asked for, and a way to ask: `open` runs at
 * once if they are here, or as soon as they are.
 */
export function useDialogs() {
  const [dialogs, setDialogs] = useState<Dialogs | null>(null);
  const whenDialogs = (open: () => void) => {
    const show = (module: Dialogs) => {
      setDialogs(module);
      open();
    };
    if (loaded) show(loaded);
    else load().then(show, () => {});
  };
  return [dialogs, whenDialogs] as const;
}

/** A button that opens one of the page's short notes. */
export function NoteButton({
  note,
  ...props
}: {
  note: 'PrivacyNote' | 'CreditsNote' | 'ImmersiveNote';
} & ComponentProps<'button'>) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const [dialogs, whenDialogs] = useDialogs();
  const Note = dialogs?.[note];
  return (
    <>
      <button
        type="button"
        ref={button}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => whenDialogs(() => setOpen(true))}
        {...props}
      />
      {Note && <Note open={open} onOpenChange={setOpen} returnFocus={button} />}
    </>
  );
}
