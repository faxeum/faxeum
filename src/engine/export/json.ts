// The big-file array scanner. V8 caps one string at about 2^29 characters (~512 MB), and a heavy user's
// ChatGPT export is bigger than that, so a whole file is never one string. The scanner walks the raw bytes,
// tracking only depth, strings and escapes, and cuts the top-level array into its elements; each one is then
// decoded and parsed on its own. UTF-8 needs no care: every byte of a multi-byte character is 0x80 or above,
// so none of them can be a bracket, a quote, a backslash or a comma.

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;

/**
 * 'start' until the array opens, 'items' inside it, 'end' once it closed. 'other' when the file is not a
 * JSON array (an object, or not JSON); 'broken' when its brackets don't match.
 */
export type ArrayState = 'start' | 'items' | 'end' | 'other' | 'broken';

export class ArraySplitter {
  /** Elements completed so far. */
  count = 0;
  state: ArrayState = 'start';
  /** false: only count elements, keep no bytes. Can change between pushes. */
  keep = true;
  private depth = 0;
  private inString = false;
  private escaped = false;
  private open = false;
  private parts: Uint8Array[] = [];

  /** Feeds the next bytes. Returns the elements they completed, each as its own bytes. */
  push(chunk: Uint8Array): Uint8Array[] {
    const done: Uint8Array[] = [];
    if (this.state !== 'start' && this.state !== 'items') return done;
    // Where the open element's bytes begin in this chunk: 0 when it began in an earlier one.
    let from = 0;
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i] as number;
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (b === BACKSLASH) this.escaped = true;
        else if (b === QUOTE) this.inString = false;
        continue;
      }
      if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09) continue;
      if (this.state === 'start') {
        if (b === OPEN_ARRAY) {
          this.state = 'items';
          this.depth = 1;
        } else if (b !== 0xef && b !== 0xbb && b !== 0xbf) {
          // anything but a byte-order mark before the bracket: not an array
          this.state = 'other';
          return done;
        }
        continue;
      }
      if (this.depth === 1) {
        if (b === COMMA || b === CLOSE_ARRAY) {
          if (this.open) this.close(chunk, from, i, done);
          if (b === CLOSE_ARRAY) {
            this.state = 'end';
            return done;
          }
          continue;
        }
        if (!this.open) {
          this.open = true;
          from = i;
        }
      }
      if (b === QUOTE) this.inString = true;
      else if (b === OPEN_ARRAY || b === OPEN_OBJECT) this.depth++;
      else if ((b === CLOSE_ARRAY || b === CLOSE_OBJECT) && --this.depth < 1) {
        this.state = 'broken';
        return done;
      }
    }
    if (this.open && this.keep) this.parts.push(chunk.subarray(from));
    return done;
  }

  private close(chunk: Uint8Array, from: number, to: number, done: Uint8Array[]) {
    this.open = false;
    this.count++;
    if (!this.keep) {
      this.parts = [];
      return;
    }
    const last = chunk.subarray(from, to);
    if (!this.parts.length) {
      done.push(last);
      return;
    }
    const whole = new Uint8Array(this.parts.reduce((sum, part) => sum + part.length, last.length));
    let at = 0;
    for (const part of [...this.parts, last]) {
      whole.set(part, at);
      at += part.length;
    }
    this.parts = [];
    done.push(whole);
  }
}

const decoder = new TextDecoder();

/** One element's bytes, parsed. undefined when it isn't valid JSON (or is too big to be one string). */
export function parseItem(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    // The error's message can quote the text, so it goes nowhere.
    return undefined;
  }
}

/** The stream's chunks, stopping (and cancelling the stream) when the signal aborts or the loop breaks. */
export async function* chunks(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

// ---- walking an object: Telegram's result.json is one object, its chats deep inside --------------------

const COLON = 0x3a;
const isSpace = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;
// the first byte of a number, true, false or null
const isBare = (b: number) =>
  b === 0x2d || (b >= 0x30 && b <= 0x39) || b === 0x74 || b === 0x66 || b === 0x6e;

/** One step on the way to a value: an object's key, or an array's index. */
export type Step = string | number;

/**
 * What the walker does with the value at a path. take: hand its bytes over. count: only say it was there.
 * enter: walk inside it (an object or an array; anything else is passed by). skip: pass it by.
 */
export type Pick = 'take' | 'count' | 'enter' | 'skip';

export interface Walked {
  path: Step[];
  /** take: the value's own bytes. count: null. */
  bytes?: Uint8Array | null;
  /** An object or array the walker entered has closed. */
  end?: true;
}

interface Frame {
  array: boolean;
  path: Step[];
  /** The key, or the index, of the value being read inside it. */
  step: Step;
}

interface Run {
  mode: 'take' | 'count' | 'skip' | 'key';
  path: Step[];
  kind: 'nested' | 'string' | 'bare';
  depth: number;
}

function join(parts: readonly Uint8Array[], last: Uint8Array): Uint8Array {
  if (!parts.length) return last;
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, last.length));
  let at = 0;
  for (const part of [...parts, last]) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/**
 * The big-file scanner for a JSON object: walks the bytes and hands over only the values the caller picks by
 * their path, each as its own bytes, so a file is never one string and nothing else is decoded or kept.
 */
export class JsonWalker {
  /** 'inside' until the top value is over, then 'end'. 'broken' when the bytes stop being JSON. */
  state: 'start' | 'inside' | 'end' | 'broken' = 'start';
  private frames: Frame[] = [];
  private expect: 'value' | 'key' | 'colon' | 'next' = 'value';
  private run: Run | null = null;
  private inString = false;
  private escaped = false;
  private parts: Uint8Array[] = [];
  private readonly pick: (path: readonly Step[]) => Pick;

  constructor(pick: (path: readonly Step[]) => Pick) {
    this.pick = pick;
  }

  /** Feeds the next bytes. Returns the values they completed and the entered containers they closed. */
  push(chunk: Uint8Array): Walked[] {
    const out: Walked[] = [];
    // where the open value's bytes begin in this chunk: 0 when it began in an earlier one
    let from = 0;
    for (let i = 0; i < chunk.length && (this.state === 'start' || this.state === 'inside'); i++) {
      const b = chunk[i] as number;
      const run = this.run;
      if (run) {
        if (this.inString) {
          if (this.escaped) this.escaped = false;
          else if (b === BACKSLASH) this.escaped = true;
          else if (b === QUOTE) {
            this.inString = false;
            if (run.kind === 'string') this.finish(chunk.subarray(from, i + 1), out);
          }
          continue;
        }
        if (run.kind === 'nested') {
          if (b === QUOTE) this.inString = true;
          else if (b === OPEN_ARRAY || b === OPEN_OBJECT) run.depth++;
          else if ((b === CLOSE_ARRAY || b === CLOSE_OBJECT) && --run.depth === 0)
            this.finish(chunk.subarray(from, i + 1), out);
          continue;
        }
        // a number, true, false or null ends where the next token starts, and that byte is read below
        if (!isSpace(b) && b !== COMMA && b !== CLOSE_ARRAY && b !== CLOSE_OBJECT) continue;
        this.finish(chunk.subarray(from, i), out);
      }
      if (isSpace(b)) continue;
      const top = this.frames.at(-1);
      if (this.expect === 'value') {
        if (this.state === 'start') {
          if (b === 0xef || b === 0xbb || b === 0xbf) continue; // a byte-order mark
          this.state = 'inside';
        }
        if (b === CLOSE_ARRAY && top?.array) {
          this.close(out);
          continue;
        }
        const nested = b === OPEN_ARRAY || b === OPEN_OBJECT;
        if (!nested && b !== QUOTE && !isBare(b)) {
          this.state = 'broken';
          break;
        }
        const path = top ? [...top.path, top.step] : [];
        const pick = this.pick(path);
        if (pick === 'enter' && nested) {
          this.frames.push({ array: b === OPEN_ARRAY, path, step: b === OPEN_ARRAY ? 0 : '' });
          this.expect = b === OPEN_ARRAY ? 'value' : 'key';
          continue;
        }
        this.start(
          pick === 'enter' ? 'skip' : pick,
          path,
          nested ? 'nested' : b === QUOTE ? 'string' : 'bare',
        );
        from = i;
      } else if (this.expect === 'key') {
        if (b === QUOTE) {
          this.start('key', [], 'string');
          from = i;
        } else if (b === CLOSE_OBJECT) this.close(out);
        else this.state = 'broken';
      } else if (this.expect === 'colon') {
        if (b === COLON) this.expect = 'value';
        else this.state = 'broken';
      } else if (b === COMMA && top) {
        if (top.array) top.step = (top.step as number) + 1;
        this.expect = top.array ? 'value' : 'key';
      } else if (top && b === (top.array ? CLOSE_ARRAY : CLOSE_OBJECT)) this.close(out);
      else this.state = 'broken';
    }
    if (this.run && (this.run.mode === 'take' || this.run.mode === 'key'))
      this.parts.push(chunk.subarray(from));
    return out;
  }

  private start(mode: Run['mode'], path: Step[], kind: Run['kind']) {
    this.run = { mode, path, kind, depth: 1 };
    this.inString = kind === 'string';
  }

  private finish(last: Uint8Array, out: Walked[]) {
    const run = this.run as Run;
    const keep = run.mode === 'take' || run.mode === 'key';
    const bytes = keep ? join(this.parts, last) : null;
    this.run = null;
    this.parts = [];
    if (run.mode === 'key') {
      const key = parseItem(bytes as Uint8Array);
      const top = this.frames.at(-1);
      if (top) top.step = typeof key === 'string' ? key : '';
      this.expect = 'colon';
      return;
    }
    if (run.mode !== 'skip') out.push({ path: run.path, bytes });
    this.settle();
  }

  private close(out: Walked[]) {
    const frame = this.frames.pop() as Frame;
    out.push({ path: frame.path, end: true });
    this.settle();
  }

  /** A value is over: a comma or a closing bracket comes next, unless it was the top value. */
  private settle() {
    if (this.frames.length) this.expect = 'next';
    else this.state = 'end';
  }
}
