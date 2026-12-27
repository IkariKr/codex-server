import { createIncrementalCounter } from 'gpt-tokenizer/encoding/o200k_base';

// Measure between chunks of the same message, excluding the initial burst
// and the time spent running tools between messages.
function sample(id: string, item: string, now: number, delta: string) {
  const counter = createIncrementalCounter({ disallowedSpecial: new Set() });
  const initial = counter.append(delta);
  return { id, item, start: now, counter, initial };
}

const streams = new Map<string, ReturnType<typeof sample>>();
self.onmessage = ({ data }) => {
  const { thread, id, item, now, delta, done } = data;
  if (done) {
    streams.delete(thread);
    return;
  }
  const stream = streams.get(thread);
  if (!stream || stream.id !== id || stream.item !== item) {
    streams.set(thread, sample(id, item, now, delta));
    return;
  }
  const tokens = stream.counter.append(delta) - stream.initial;
  const elapsed = now - stream.start;
  if (elapsed >= 100 && tokens > 0) {
    self.postMessage({ thread, id, item, rate: tokens * 1000 / elapsed });
  }
};
