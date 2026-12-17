/**
 * In-page replacements for window.confirm / prompt / alert and for file
 * downloads. Sandboxed hosts (e.g. the Claude artifact frame) block the
 * native dialogs and script-started downloads, so every one of them goes
 * through this host instead.
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';

type Req =
  | { kind: 'confirm'; title: string; message: string; ok: string; cancel: string; danger?: boolean; resolve: (v: boolean) => void }
  | { kind: 'prompt'; title: string; message: string; value: string; resolve: (v: string | null) => void }
  | { kind: 'alert'; title: string; message: string; resolve: () => void }
  | { kind: 'export'; title: string; name: string; text: string; type: string; resolve: () => void };

const useDialogs = create<{ queue: Req[]; push: (r: Req) => void; pop: () => void }>((set, get) => ({
  queue: [],
  push: (r) => set({ queue: [...get().queue, r] }),
  pop: () => set({ queue: get().queue.slice(1) }),
}));

export function uiConfirm(message: string, opts: { title?: string; ok?: string; cancel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => useDialogs.getState().push({ kind: 'confirm', title: opts.title ?? 'Please confirm', message, ok: opts.ok ?? 'OK', cancel: opts.cancel ?? 'Cancel', danger: opts.danger, resolve }));
}
export function uiPrompt(message: string, value = '', title = 'Enter a value'): Promise<string | null> {
  return new Promise((resolve) => useDialogs.getState().push({ kind: 'prompt', title, message, value, resolve }));
}
export function uiAlert(message: string, title = 'Notice'): Promise<void> {
  return new Promise((resolve) => useDialogs.getState().push({ kind: 'alert', title, message, resolve }));
}
export function uiExport(name: string, text: string, type = 'application/json'): Promise<void> {
  return new Promise((resolve) => useDialogs.getState().push({ kind: 'export', title: `Export ${name}`, name, text, type, resolve }));
}

export function DialogHost() {
  const { queue, pop } = useDialogs();
  const r = queue[0];
  const [val, setVal] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (r?.kind === 'prompt') { setVal(r.value); setTimeout(() => input.current?.select(), 0); } setCopied(null); }, [r]);
  useEffect(() => {
    if (!r) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });
  if (!r) return null;
  function close(ok: boolean) {
    if (!r) return;
    if (r.kind === 'confirm') r.resolve(ok);
    else if (r.kind === 'prompt') r.resolve(ok ? val : null);
    else r.resolve();
    pop();
  }
  const copy = async () => {
    if (r.kind !== 'export') return;
    try { await navigator.clipboard.writeText(r.text); setCopied('Copied to clipboard.'); }
    catch { setCopied('Copy was blocked here: select the text below and copy it manually.'); }
  };
  const save = () => {
    if (r.kind !== 'export') return;
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([r.text], { type: r.type }));
      a.download = r.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setCopied('If no file appeared, this page cannot start downloads: use Copy instead.');
    } catch { setCopied('This page cannot start downloads: use Copy instead.'); }
  };
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(false); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={r.title}>
        <h3>{r.title}</h3>
        {r.kind !== 'export' && <div style={{ whiteSpace: 'pre-wrap', margin: '6px 0 10px' }}>{r.message}</div>}
        {r.kind === 'prompt' && (
          <input ref={input} className="grow" style={{ width: '100%' }} value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') close(true); }} />
        )}
        {r.kind === 'export' && (
          <>
            <div className="small muted">{r.name} · {(r.text.length / 1024).toFixed(1)} KB</div>
            <textarea readOnly rows={10} value={r.text} onFocus={(e) => e.currentTarget.select()} style={{ margin: '6px 0' }} />
            {copied && <div className="small">{copied}</div>}
          </>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <span className="spacer" />
          {r.kind === 'export' ? (
            <><button className="primary" onClick={copy}>Copy</button><button onClick={save}>Download file</button><button onClick={() => close(true)}>Close</button></>
          ) : r.kind === 'alert' ? (
            <button className="primary" autoFocus onClick={() => close(true)}>OK</button>
          ) : (
            <>
              <button onClick={() => close(false)}>{r.kind === 'confirm' ? r.cancel : 'Cancel'}</button>
              <button className={r.kind === 'confirm' && r.danger ? 'danger' : 'primary'} autoFocus={r.kind === 'confirm'} onClick={() => close(true)}>{r.kind === 'confirm' ? r.ok : 'OK'}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
