import {useEffect, useRef} from 'react';
import {X} from 'lucide-react';

export interface FullLoginDialogProps {
  open: boolean;
  username: string;
  password: string;
  busy: boolean;
  error: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void | Promise<void>;
  onClose: () => void;
}

export function attachNativeAutofocus(
  el: {setAttribute: (name: string, value: string) => void} | null,
): void {
  el?.setAttribute('autofocus', '');
}

export function isPointOutsideRect(
  point: {clientX: number; clientY: number},
  rect: {left: number; right: number; top: number; bottom: number},
): boolean {
  return (
    point.clientX < rect.left ||
    point.clientX > rect.right ||
    point.clientY < rect.top ||
    point.clientY > rect.bottom
  );
}

export function attachClosedByFallback(
  dialog: {
    getBoundingClientRect: () => {left: number; right: number; top: number; bottom: number};
    addEventListener: (type: string, listener: (event: any) => void) => void;
    removeEventListener: (type: string, listener: (event: any) => void) => void;
    close: () => void;
  },
  isBusy: () => boolean,
): () => void {
  let pressedOutside = false;
  const onPointerDown = (event: {clientX: number; clientY: number}) => {
    if (isBusy()) {
      pressedOutside = false;
      return;
    }
    pressedOutside = isPointOutsideRect(event, dialog.getBoundingClientRect());
  };
  const onPointerUp = (event: {clientX: number; clientY: number}) => {
    const startedOutside = pressedOutside;
    pressedOutside = false;
    if (isBusy() || !startedOutside) return;
    if (isPointOutsideRect(event, dialog.getBoundingClientRect())) {
      dialog.close();
    }
  };
  dialog.addEventListener('pointerdown', onPointerDown);
  dialog.addEventListener('pointerup', onPointerUp);
  return () => {
    dialog.removeEventListener('pointerdown', onPointerDown);
    dialog.removeEventListener('pointerup', onPointerUp);
  };
}

export function handleFullLoginDialogCancel(
  event: {preventDefault: () => void},
  busy: boolean,
  onClose: () => void,
): void {
  event.preventDefault();
  if (!busy) onClose();
}

export function handleFullLoginDialogClose(
  dialog: {returnValue: string},
  state: {open: boolean; busy: boolean},
  onClose: () => void,
): void {
  dialog.returnValue = '';
  if (state.open && !state.busy) onClose();
}

export function FullLoginDialog({
  open,
  username,
  password,
  busy,
  error,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  onClose,
}: FullLoginDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') return;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      return attachClosedByFallback(dialog, () => busyRef.current);
    }
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="full-login-dialog"
      aria-labelledby="full-login-title"
      {...({closedby: busy ? 'none' : 'any'} as any)}
      onCancel={event => handleFullLoginDialogCancel(event, busy, onClose)}
      onClose={event =>
        handleFullLoginDialogClose(
          event.currentTarget,
          {open: openRef.current, busy: busyRef.current},
          onClose,
        )
      }
    >
      <header className="full-login-head">
        <h1 id="full-login-title">Sign in for Full Console</h1>
        <button
          type="button"
          className="icon-button"
          aria-label="Close sign in"
          disabled={busy}
          onClick={() => {
            if (!busy) onClose();
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="full-login-body">
        <p className="muted full-login-lead">
          Upgrade this tab from Scoped Presentation to your full local session. Your current workspace destination is preserved.
        </p>
        <div
          className={'login-error-slot' + (error ? ' is-active' : '')}
          aria-live="assertive"
          aria-atomic="true"
        >
          {error && (
            <p role="alert" className="warning">
              {error}
            </p>
          )}
        </div>
        <form
          id="full-login-form"
          onSubmit={event => {
            event.preventDefault();
            if (!busy) void onSubmit();
          }}
        >
          <label>
            Username
            <input
              ref={attachNativeAutofocus}
              autoFocus
              autoComplete="username"
              value={username}
              onChange={event => onUsernameChange(event.target.value)}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={event => onPasswordChange(event.target.value)}
              required
            />
          </label>
        </form>
      </div>
      <footer className="full-login-actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (!busy) onClose();
          }}
        >
          Stay in Scoped Presentation
        </button>
        <button
          type="submit"
          form="full-login-form"
          className="primary"
          disabled={busy}
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </footer>
    </dialog>
  );
}
