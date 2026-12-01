import { createInterface, type Interface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export interface Prompter {
  /** True on a terminal: invalid answers are asked again. Piped input fails instead. */
  readonly interactive: boolean;
  ask(question: string): Promise<string>;
  /** Like ask(), without echoing what's typed. */
  askHidden(question: string): Promise<string>;
  close(): void;
}

/**
 * Questions on stdin/stdout. On a terminal each question gets its own
 * readline, the hidden ones writing their echo to nowhere. Piped input (CI,
 * scripts) is read as one stream of answers, a line per question, in order.
 */
export function createPrompter(input = process.stdin, output = process.stdout): Prompter {
  if (!input.isTTY) {
    const rl = createInterface({ input, terminal: false });
    const lines = rl[Symbol.asyncIterator]();
    const next = async (question: string) => {
      output.write(question);
      const line = await lines.next();
      if (line.done) throw new Error(`No answer on stdin for: ${question.trim()}`);
      output.write('\n');
      return line.value as string;
    };
    return { interactive: false, ask: next, askHidden: next, close: () => rl.close() };
  }

  const once = async (question: string, hidden: boolean) => {
    const muted = new Writable({ write: (_chunk, _encoding, done) => done() });
    let rl: Interface | undefined;
    try {
      if (hidden) {
        output.write(question);
        rl = createInterface({ input, output: muted, terminal: true });
        return await rl.question('');
      }
      rl = createInterface({ input, output, terminal: true });
      return await rl.question(question);
    } finally {
      rl?.close();
      if (hidden) output.write('\n');
    }
  };
  return {
    interactive: true,
    ask: (q) => once(q, false),
    askHidden: (q) => once(q, true),
    close: () => undefined,
  };
}

/** `y`/`yes` or `n`/`no` (any case); blank takes the default. Null for anything else. */
export function parseYesNo(answer: string, fallback: boolean): boolean | null {
  const a = answer.trim().toLowerCase();
  if (!a) return fallback;
  if (a === 'y' || a === 'yes') return true;
  if (a === 'n' || a === 'no') return false;
  return null;
}
