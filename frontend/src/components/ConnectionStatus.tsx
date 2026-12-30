import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';

type Phase = 'quiet' | 'retrying' | 'lost';

export function useConnectionStatus(ready: boolean, connected: boolean, sidebarOpen: boolean) {
  const [phase, setPhase] = useState<Phase>('quiet');
  const [wide, setWide] = useState(() => matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const query = matchMedia('(min-width: 1024px)');
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  // A WebSocket handshake alone doesn't end an upstream outage.
  useEffect(() => {
    setPhase('quiet');
    if (!ready || connected) return;
    const amber = window.setTimeout(() => setPhase('retrying'), 10000);
    const red = window.setTimeout(() => setPhase('lost'), 30000);
    return () => {
      clearTimeout(amber);
      clearTimeout(red);
    };
  }, [ready, connected]);
  return { wide, inSidebar: wide || sidebarOpen, phase: connected ? 'quiet' as const : phase };
}

export function ConnectionStatus({ phase, connected, socketOpen, reconnect, mobile }: {
  phase: Phase; connected: boolean; socketOpen: boolean; reconnect: () => void; mobile: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [inspecting, setInspecting] = useState(false);
  const lost = phase === 'lost';
  const quiet = phase === 'quiet';
  const label = connected ? t('core.online') : lost ? t('core.lost') : t('core.reconnect');
  useEffect(() => {
    if (connected) dialog.current?.close();
  }, [connected]);
  if (mobile && quiet) return null;
  return <>
    <button type="button" aria-label={t('core.connection')} data-connection={phase}
      onClick={() => { setInspecting(true); dialog.current?.showModal(); }}
      className="relative inline-flex shrink-0 items-center gap-1.5 text-xs before:absolute before:-inset-2">
      <span className={'inline-block h-2.5 w-2.5 rounded-full ' + (quiet ? 'bg-sky-400' :
        lost ? 'bg-red-500' : 'bg-amber-400 motion-safe:animate-pulse')} />
      {lost && <span role="status" className="text-(--theme-fg)">{label}</span>}
    </button>
    <dialog ref={dialog} onClose={() => setInspecting(false)} aria-label={t('core.connection')} onClick={e => {
      if (e.target === e.currentTarget) dialog.current?.close();
    }} className="m-auto w-72 rounded-2xl bg-(--theme-panel) text-(--theme-fg) shadow-xl backdrop:bg-black/40">
      <div className="p-5">
        <h2 className="font-semibold">{t('core.connection')}</h2>
        <p className="mt-3 text-sm">{inspecting ? label : null}</p>
        {!connected && <p className="mt-1 text-xs text-(--theme-muted)">{socketOpen ? t('core.upstreamWait') : t('core.serverWait')}</p>}
        <div className="mt-4 flex justify-end gap-3 text-sm">
          <button type="button" className="p-2" onClick={() => dialog.current?.close()}>{t('core.dismissStatus')}</button>
          {!connected && <button type="button" className="rounded-xl bg-(--theme-card) px-3" onClick={() => {
            dialog.current?.close();
            reconnect();
          }}>{t('core.retryConnection')}</button>}
        </div>
      </div>
    </dialog>
  </>;
}
