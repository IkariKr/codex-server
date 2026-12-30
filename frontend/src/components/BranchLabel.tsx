import { useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';

export function BranchLabel({threadId, revision}: {threadId: string; revision: number}) {
  const [name, setName] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let pending = false;
    async function refresh() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const response = await fetch('/api/git/branch?threadId=' + encodeURIComponent(threadId),
          {signal, cache:'no-store', redirect:'error'});
        const data = response.ok ? await response.json() : null;
        if (!signal.aborted && typeof data?.branch === 'string') setName(data.branch);
      } catch {
        // Keep the last branch for this thread until the next successful read.
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh, {signal});
    window.addEventListener('pageshow', refresh, {signal});
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [threadId, revision]);

  return name ? <span data-testid="git-branch" title={name} className="flex min-w-0 items-center gap-1.5 text-sm">
    <GitBranch size={15} className="shrink-0" />
    <bdi className="truncate">{name}</bdi>
  </span> : null;
}
