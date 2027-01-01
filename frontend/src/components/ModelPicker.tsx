import { slideOut } from './slideOut';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Gauge, RefreshCw, X, Zap } from 'lucide-react';
import { t } from '../i18n.ts';
import type { ModelInfo } from '../types';
import { levels, fastTier, selectModel, type Selection } from '../modelSelection';
import { ModelUsage, type UsageState } from './ModelUsage';
import './model-picker.css';

type Props = {
  models: ModelInfo[];
  selection: Selection;
  onChange: (value: Selection) => void;
  usage: UsageState;
};

export function label(value: string) {
  const names: Record<string,string> = {
    none:t('input.noEffort'), minimal:t('input.minimal'), low:t('input.low'),
    medium:t('input.medium'), high:t('input.high'), xhigh:t('input.xhigh'),
    max:t('picker.max'), ultra:t('picker.ultra'), persistent:t('picker.persistent'),
  };
  return names[value] ?? value;
}

export function Controls({model,selection,onChange}: Pick<Props,'selection'|'onChange'> & {model:ModelInfo}) {
  const options = levels(model);
  const index = options.indexOf(selection.effort);
  const position = (i:number) => i * 100 / (options.length - 1) + '%';
  const set = (effort:string) => onChange({...selection,effort});
  return <>
    {fastTier(model) && <button className="mp-fast" role="switch" aria-label={t('picker.fast')}
      aria-checked={selection.fast} onClick={() => onChange({...selection,fast:!selection.fast})}>
      <Zap size={17} fill={selection.fast?'currentColor':'none'}/> Fast <i/>
    </button>}
    {options.length > 1 && <div className="mp-scale" style={{'--steps':options.length} as React.CSSProperties}>
      <div className="mp-track">
        <div className="mp-fill" style={{width:position(index)}}/>
        {options.map((v,i)=><i key={v} style={{left:position(i)}}/>)}
        <b style={{left:position(index)}}/>
        <input type="range" aria-label={t('input.effort')} aria-valuetext={label(selection.effort)}
          min={0} max={options.length-1} step={1} value={index}
          onChange={e=>set(options[e.target.valueAsNumber])}/>
      </div>
      {options.map(v=><button key={v} title={label(v)} aria-pressed={v===selection.effort}
        onClick={()=>set(v)}>{label(v)}</button>)}
    </div>}
  </>;
}

export function ModelPicker({models,selection,onChange,usage}:Props) {
  const [open,setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [desktop,setDesktop] = useState(false);
  const [expanded,setExpanded] = useState(false);
  const [showUsage,setShowUsage] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = () => slideOut(dialog.current?.querySelector<HTMLElement>('.mp-sheet') ?? null, () => setOpen(false));
  const active = useRef<HTMLDivElement>(null);
  const start = useRef(0);
  const current = models.find(m=>m.model===selection.model);
  useLayoutEffect(()=>{
    const button = trigger.current;
    const popup = dialog.current;
    if (!open || !button || !popup) return;
    const position = () => {
      const wide = window.matchMedia('(min-width: 1024px)').matches;
      setDesktop(wide);
      if (!wide) return;
      const rect = button.getBoundingClientRect();
      popup.style.setProperty('--anchor-x', Math.max(8,rect.left)+'px');
      popup.style.setProperty('--anchor-bottom', Math.max(8,Math.min(innerHeight-220,innerHeight-rect.top+6))+'px');
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(button);
    if (button.parentElement) observer.observe(button.parentElement);
    window.addEventListener('resize',position);
    return ()=>{
      observer.disconnect();
      window.removeEventListener('resize',position);
    };
  },[open]);
  useEffect(()=>{
    const node = dialog.current;
    if (!open || !node) return;
    node.showModal();
    const back = () => dismiss();
    history.pushState({...history.state, modelSheet:true},'');
    window.addEventListener('popstate',back);
    return ()=>{
      window.removeEventListener('popstate',back);
      node.close();
      if (history.state?.modelSheet) history.back();
    };
  },[open]);
  useEffect(()=>{
    if (!open) return;
    const timer = setTimeout(()=>active.current?.scrollIntoView({block:'nearest'}),210);
    return ()=>clearTimeout(timer);
  },[open,selection.model]);
  return <>
    {current && <button ref={trigger} data-testid="model-picker-trigger" className="mp-trigger" type="button"
      aria-haspopup="dialog" aria-expanded={open} onClick={()=>{usage.refresh();setExpanded(false);setShowUsage(false);setOpen(true)}}>
      {selection.fast && <Zap size={15} className="text-sky-400" fill="currentColor" aria-label={t('picker.fast')}/>}
      <span className="truncate text-slate-100">{current.displayName || current.model}</span>
      <span>{label(selection.effort)}</span><ChevronDown size={15}/>
    </button>}
    {open && createPortal(<dialog ref={dialog} className="mp-overlay mp-picker" aria-label={t('input.model')}
      onCancel={e=>{e.preventDefault();dismiss()}}
      onClick={e=>{if(e.target===e.currentTarget)dismiss()}}>
      <section className="mp-sheet" data-testid="model-picker-sheet">
        <header onPointerDown={e=>{start.current=e.clientY;if(e.target===e.currentTarget)e.currentTarget.setPointerCapture(e.pointerId)}}
          onPointerUp={e=>{if(e.clientY-start.current>45)dismiss()}}>
          {t('input.model')}
          {desktop ? <button aria-label={t('picker.refreshUsage')} title={t('picker.refreshUsage')}
            onClick={()=>{setShowUsage(true);usage.refresh()}}><RefreshCw size={13}/></button> :
          <button aria-label={t('core.close')} onClick={()=>dismiss()}><X size={20}/></button>}
        </header>
        <div className="mp-list">
          {models.map(m=>{
            const selected=m===current;
            const visible=selected && (!desktop || expanded);
            return <div key={m.model} ref={selected?active:null}>
              <button className="mp-row" aria-expanded={visible} onClick={()=>{
                if (desktop) setExpanded(!visible);
                if (!desktop || !selected) onChange(selectModel(m,selection));
              }}>
                <span className="truncate mr-auto">{m.displayName || m.model}</span>
                {selected ? <><span className="text-sm text-slate-400">{label(selection.effort)}</span>
                  <Check size={19} className="text-sky-400"/></> : <ChevronRight size={17} className="text-slate-500"/>}
              </button>
              <div className="mp-fold" inert={!visible}>
                <div><Controls model={m} selection={selected?selection:selectModel(m,selection)} onChange={onChange}/></div>
              </div>
            </div>;
          })}
        </div>
        {desktop && <button className="mp-usage-toggle" aria-expanded={showUsage} onClick={()=>setShowUsage(!showUsage)}>
          <Gauge size={14}/>{t('picker.viewUsage')}
          {showUsage ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
        </button>}
        {(!desktop || showUsage) && <ModelUsage usage={usage} model={current}/>}
      </section>
    </dialog>,document.body)}
  </>;
}
