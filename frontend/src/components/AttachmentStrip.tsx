import { t } from '../i18n.ts';
import { useState } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import Lightbox from 'yet-another-react-lightbox';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/styles.css';
import type { UploadedAttachment } from '../types';

export interface DraftAttachment {
  file?: File;
  preview?: string;
  uploaded?: UploadedAttachment;
  error?: string;
}

interface Props {
  items: DraftAttachment[];
  sending: boolean;
  retryDisabled: boolean;
  onRetry: (item: DraftAttachment) => void;
  onRemove: (item: DraftAttachment) => void;
}

export function AttachmentStrip({ items, sending, retryDisabled, onRetry, onRemove }: Props) {
  const [selected, setSelected] = useState<string>();
  const images = items.filter(item => item.preview);
  const index = images.findIndex(item => item.preview === selected);

  return (
    <>
      <div className="mb-2 flex items-center gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map(({ file, preview, uploaded, error }, i) => (
          <div key={preview ?? i} className={`relative shrink-0 overflow-hidden rounded-2xl bg-slate-800 ${preview ? 'h-[120px] w-24' : 'flex items-center gap-2 py-2 pl-3 pr-10 text-xs'}`}>
            {preview ? (
              <button type="button" className="block h-full w-full" onClick={() => setSelected(preview)}>
                <img src={preview} alt={uploaded?.filename ?? file?.name} className="h-full w-full object-cover" />
              </button>
            ) : <span className="max-w-36 truncate">{uploaded?.filename ?? file?.name}</span>}
            {!uploaded && (
              <div className={preview ? 'absolute bottom-1 left-1 rounded-full bg-black/75 p-1 text-xs text-white' : ''}>
                {error ? (
                  <button type="button" title={error} disabled={retryDisabled} className="px-2 py-1 text-rose-200" onClick={() => onRetry(items[i])}>
                    {t('files.retry')}
                  </button>
                ) : <LoaderCircle aria-label={t('files.upload')} className="h-4 w-4 animate-spin" />}
              </div>
            )}
            <button type="button" aria-label={t('files.remove', { name: uploaded?.filename ?? file?.name })} disabled={sending}
              className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/65 text-white"
              onClick={() => onRemove(items[i])}>
              <X size={18} />
            </button>
          </div>
        ))}
      </div>
      {index >= 0 && (
        <Lightbox
          open index={index} close={() => setSelected(undefined)}
          slides={images.map(item => ({ src: item.preview!, alt: item.uploaded?.filename ?? item.file?.name }))}
          labels={{ Close: t('files.close'), Previous: t('files.previous'), Next: t('files.following'),
            'Zoom in': t('files.zoomIn'), 'Zoom out': t('files.zoomOut') }}
          plugins={[Zoom]}
          carousel={{ finite: true, padding: 0 }}
          toolbar={{ buttons: ['close'] }}
          render={{ buttonZoom: () => null, buttonPrev: () => null, buttonNext: () => null, iconClose: () => <X size={24} /> }}
          styles={{
            toolbar: { left: 12, right: 'auto', top: 'max(12px, env(safe-area-inset-top))' },
            button: { background: '#303030', borderRadius: '50%', color: 'white' },
          }}
        />
      )}
    </>
  );
}
