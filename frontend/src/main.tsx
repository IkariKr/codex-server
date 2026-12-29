import { handleCodeAction } from './utils/codeBlock'
import { preferences } from './preferences'
import { locale } from './i18n.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

document.documentElement.lang = locale
document.addEventListener('click', handleCodeAction)
if ('vibrate' in navigator) {
  document.addEventListener('click',event=>{
    if(event.isTrusted && preferences().haptic && event.target instanceof Element &&
       event.target.closest('button:not(:disabled),input[type=checkbox]:not(:disabled)')) navigator.vibrate(10)
  })
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
