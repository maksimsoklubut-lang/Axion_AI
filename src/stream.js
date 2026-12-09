import { graphemeSegments } from '../assets/vendor/grapheme.js';
const native =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
export function segments(text) {
  // Plain ASCII has only one multi-code-point grapheme, CRLF.
  if (/^[\x20-\x7e\n]*$/.test(text)) return text.split('');
  return Array.from(native ? native.segment(text) : graphemeSegments(text), (item) => item.segment);
}
const styles = { smooth: [70, 140], natural: [50, 185], slow: [26, 300] };
// The transport never waits for a reveal. One trailing cluster stays open for
// combining marks, split surrogate pairs and emoji continuations in the next delta.
export class Reveal {
  constructor(append, reset, style = 'smooth', clock = () => performance.now()) {
    Object.assign(this, {
      append,
      reset,
      style,
      clock,
      queue: [],
      offset: 0,
      carry: '',
      frame: 0,
      rate: 0,
      credit: 0,
      previous: 0,
      arrival: null,
    });
  }
  push(chunk) {
    if (!chunk) return;
    let text = this.carry + chunk;
    // Keep a trailing high surrogate with the preceding cluster until its
    // low surrogate arrives (a split emoji after a ZWJ must stay intact).
    const partial = /[\uD800-\uDBFF]$/.test(text) ? text.slice(-1) : '';
    if (partial) text = text.slice(0, -1);
    // A large snapshot should catch up in bulk. Segment only a short tail
    // into queue entries, even when the backend returns a whole answer.
    if (text.length > 4096) {
      const section = native?.segment(text);
      let cutoff = section?.containing?.(text.length - 1024)?.index;
      if (cutoff === undefined) {
        cutoff = 0;
        for (const segment of graphemeSegments(text)) {
          if (segment.index > text.length - 1024) break;
          cutoff = segment.index;
        }
      }
      this.take(this.pending);
      if (cutoff) this.append(text.slice(0, cutoff));
      text = text.slice(cutoff);
    }
    const units = segments(text);
    this.carry = (units.pop() || '') + partial;
    if (this.style === 'instant') {
      if (units.length) this.append(units.join(''));
      return;
    }
    const now = this.clock();
    if (this.arrival !== null) {
      const rate = (1000 * units.length) / Math.max(8, now - this.arrival);
      this.rate = this.rate * 0.75 + Math.min(rate, 5000) * 0.25;
    }
    this.arrival = now;
    if (this.offset > 1024) {
      this.queue = this.queue.slice(this.offset);
      this.offset = 0;
    }
    this.queue = this.queue.concat(units);
    if (this.pending > 2048) this.take(this.pending - 512);
    if (!this.frame && this.pending) {
      this.previous = now;
      this.credit = 1;
      this.frame = requestAnimationFrame((t) => this.tick(t));
    }
  }
  get pending() {
    return this.queue.length - this.offset;
  }
  take(count) {
    const end = Math.min(this.offset + count, this.queue.length);
    if (end > this.offset) this.append(this.queue.slice(this.offset, end).join(''));
    this.offset = end;
  }
  tick(time) {
    this.frame = 0;
    const [floor, latency] = styles[this.style] || styles.smooth;
    const dt = Math.max(0, time - this.previous);
    this.previous = time;
    const speed = Math.max(floor, this.rate, (this.pending * 1000) / latency);
    this.credit += (dt * speed) / 1000;
    const count = Math.floor(this.credit);
    this.credit -= count;
    this.take(time - this.arrival > latency ? this.pending : count);
    if (this.pending) this.frame = requestAnimationFrame((t) => this.tick(t));
    else {
      this.queue = [];
      this.offset = 0;
    }
  }
  clear() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.queue = [];
    this.offset = 0;
    this.carry = '';
    this.arrival = null;
  }
  replace(text) {
    this.clear();
    this.reset();
    this.push(text);
  }
  finish() {
    this.take(this.pending);
    if (this.carry) this.append(this.carry);
    this.clear();
  }
}
