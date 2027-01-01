import { slideOut } from './slideOut';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronsUpDown, Monitor, Plus, Trash2, X } from 'lucide-react';
import { t } from '../i18n';
import './device-picker.css';

const key = 'codex-server.devices.v1';
type Port = { postMessage: (s:string) => void };
const native = window as Window & { CodexHosts?: Port; CodexDevice?: Port };

function canonical(value: string) {
  const url = new URL(value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || url.port === '0') throw Error();
  return url.origin;
}

function saved() {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(data)) return data.filter((s): s is string => {
      try { return typeof s === 'string' && canonical(s) === s && s !== location.origin; }
      catch { return false; }
    });
  } catch { /* Storage unavailable */ }
  return [];
}

// Convert computed colors (including color-mix) to sRGB for Android.
function sheetColors() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  const probe = document.createElement('span');
  document.body.appendChild(probe);
  try {
    return ['panel','fg','muted'].map(key => {
      probe.style.color = 'var(--theme-' + key + ')';
      ctx.fillStyle = getComputedStyle(probe).color;
      ctx.fillRect(0,0,1,1);
      const [r,g,b] = ctx.getImageData(0,0,1,1).data;
      return (r << 16) | (g << 8) | b;
    });
  } finally { probe.remove(); }
}

export function DevicePicker({name, online}: {name?:string; online:boolean}) {
  const [open,setOpen] = useState(false);
  useEffect(() => {
    native.CodexHosts?.postMessage(online ? 'socket:open' : 'socket:closed');
    if (online && name) native.CodexHosts?.postMessage('name:' + name.slice(0,255));
  },[online,name]);
  const label = name || location.hostname;
  return <>
    <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-xl text-left hover:bg-(--theme-card)"
      title={location.origin} aria-haspopup="dialog" onClick={() => {
        if (native.CodexHosts) {
          try { native.CodexHosts.postMessage('colors:' + sheetColors().join(',')); }
          finally { native.CodexHosts.postMessage('open'); }
        }
        else if (native.CodexDevice) native.CodexDevice.postMessage('settings');
        else setOpen(true);
      }}>
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-(--theme-card) text-(--theme-accent) lg:size-9">
        <Monitor size={19}/>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{label}</span>
        <span className="flex items-center gap-1.5 text-xs text-(--theme-muted)">
          <span className={online ? 'size-2 rounded-full bg-emerald-400' : 'size-2 rounded-full bg-current'} />
          <span className="sr-only">{t(online ? 'core.online' : 'core.notConnected')}</span>
          <span className="truncate">{location.protocol === 'https:' ? 'WSS' : 'WS'} · {location.host}</span>
        </span>
      </span>
      <ChevronsUpDown size={16} className="shrink-0 text-(--theme-muted)"/>
    </button>
    {open && <WebDevices online={online} label={label} close={()=>setOpen(false)}/>}
  </>;
}

function DeviceStatus({url, online}: {url?:string; online?:boolean}) {
  const [state,setState] = useState<'deviceChecking'|'deviceOffline'|'deviceOnline'|'deviceUnknown'>('deviceChecking');
  useEffect(()=>{
    if (!url) return;
    if (location.protocol === 'https:' && url.startsWith('http:')) {
      setState('deviceUnknown');
      return;
    }
    let stopped = false;
    let timer: number;
    let request: AbortController;
    async function check() {
      request = new AbortController();
      const timeout = window.setTimeout(()=>request.abort(),3500);
      try {
        const response = await fetch(url + '/api/ping', {
          credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer', signal:request.signal,
        });
        const data = response.ok ? await response.json().catch(()=>null) : null;
        if (!stopped) setState(data?.codexServer === true ? 'deviceOnline' : 'deviceUnknown');
      } catch {
        if (!stopped) setState('deviceOffline');
      } finally {
        clearTimeout(timeout);
        if (!stopped) timer = window.setTimeout(check,15000);
      }
    }
    void check();
    return ()=>{ stopped=true; clearTimeout(timer); request.abort(); };
  },[url]);
  const status = url ? state : online ? 'deviceOnline' : 'deviceOffline';
  return <span className="inline-flex shrink-0 items-center gap-1 text-xs text-(--theme-muted)">
    <span className={status==='deviceOnline' ? 'size-2 rounded-full bg-emerald-400' : 'size-2 rounded-full bg-current'}/>
    {t(`core.${status}`)}
  </span>;
}

function WebDevices({label,online,close}:{label:string;online:boolean;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [devices,setDevices] = useState(saved);
  const [adding,setAdding] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>{
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  },[adding]);
  function save(next:string[]) {
    try { localStorage.setItem(key,JSON.stringify(next)); }
    catch { setError(t('core.deviceStorage')); return false; }
    setDevices(next);
    setError('');
    return true;
  }
  useEffect(()=>{
    if (!adding) return;
    const back = () => slideOut(dialog.current, () => { setAdding(false); setError(''); });
    window.addEventListener('popstate',back);
    return () => window.removeEventListener('popstate',back);
  },[adding]);

  function backToList() {
    if (history.state?.addDevice) history.back();
    else slideOut(dialog.current, () => { setAdding(false); setError(''); });
  }

  if (adding) return <dialog key="add" ref={dialog} className="connection-page" aria-label={t('core.addDevice')}
    onCancel={e=>{e.preventDefault();backToList();}}>
    <button className="connection-back" aria-label={t('core.back')} onClick={backToList}><ArrowLeft size={22}/></button>
    <main>
      <img src="/icon.svg" width="60" height="60" alt=""/>
      <h1>Codex Server</h1>
      <p>{t('core.deviceIntro')}</p>
      <form onSubmit={e=>{
        e.preventDefault();
        let url;
        try { url = canonical(String(new FormData(e.currentTarget).get('address'))); }
        catch { setError(t('core.deviceInvalid')); return; }
        if (url !== location.origin) {
          if (!devices.includes(url) && !save([url,...devices])) return;
          window.open(url,'_blank','noopener,noreferrer');
        }
        backToList();
      }}>
        <label htmlFor="device-address">{t('core.deviceAddress')}</label>
        <input id="device-address" required name="address" type="url" inputMode="url" autoCapitalize="off"
          spellCheck={false} autoComplete="off" placeholder="https://codex.example.com"/>
        <small>{t('core.deviceExample')} http://192.168.1.10:8790</small>
        {error && <p role="alert">{error}</p>}
        <button type="submit">{t('core.deviceConnect')}</button>
      </form>
      <small>{t('core.deviceHttp')}</small>
    </main>
  </dialog>;

  const dismiss = () => slideOut(dialog.current, close);
  const title = t('core.devices');
  return <dialog key="list" className="device-sheet" ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault(); dismiss();}}
    onClick={e=>{if(e.target===e.currentTarget) dismiss();}}>
    <div className="p-4">
      <div className="flex items-center justify-between">
        <h2 className="flex-1 px-2 font-semibold">{title}</h2>
        <button aria-label={t('core.close')} onClick={dismiss}><X size={18}/></button>
      </div>
      <div className="device-list">
        <div className="my-2 flex items-center gap-3 rounded-xl bg-(--theme-card) p-3">
          <Monitor size={18}/><div className="min-w-0 flex-1"><div className="truncate">{label}</div>
          <div className="truncate text-xs text-(--theme-muted)">{location.origin}</div></div><DeviceStatus online={online}/><Check size={17}/>
        </div>
        {devices.map(url=><div key={url} className="flex items-center gap-1">
          <a href={url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate rounded-xl p-3 hover:bg-(--theme-card)">{url}</a>
          <DeviceStatus url={url}/>
          <button aria-label={t('core.delete')} onClick={()=>{if(confirm(t('core.removeDevice')+'\n'+url)) save(devices.filter(x=>x!==url));}}><Trash2 size={16}/></button>
        </div>)}
      </div>
        <button className="w-full gap-2" onClick={()=>{history.pushState({...history.state,addDevice:true},'');setAdding(true);setError('');}}><Plus size={18}/>{t('core.addDevice')}</button>
        <p className="px-2 text-xs text-(--theme-muted)">{t('core.deviceHint')}</p>
      {error && <p role="alert">{error}</p>}
    </div>
  </dialog>;
}
