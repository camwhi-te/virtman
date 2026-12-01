import type { CommandIo } from './user.commands.js';
import { chooseRole } from './user.commands.js';
import { parseYesNo, type Prompter } from './prompt.js';

function io(answers: string[], interactive = true): CommandIo & { printed: string[]; asked: string[] } {
  const printed: string[] = [];
  const asked: string[] = [];
  const prompter: Prompter = {
    interactive,
    ask: (q) => {
      asked.push(q);
      return Promise.resolve(answers.shift() ?? '');
    },
    askHidden: (q) => {
      asked.push(q);
      return Promise.resolve(answers.shift() ?? '');
    },
    close: () => undefined,
  };
  return { prompter, print: (l) => printed.push(l), printed, asked };
}

describe('chooseRole', () => {
  it('makes the user an admin without asking when no enabled admin exists', async () => {
    const t = io([]);
    expect(await chooseRole(false, false, t)).toBe('admin'); // even with --no-admin
    expect(t.asked).toEqual([]);
    expect(t.printed[0]).toMatch(/no admin yet/);
  });

  it('follows --admin / --no-admin without asking', async () => {
    const t = io([]);
    expect(await chooseRole(true, true, t)).toBe('admin');
    expect(await chooseRole(true, false, t)).toBe('user');
    expect(t.asked).toEqual([]);
  });

  it('asks otherwise, defaulting to a standard user, and asks again on a terminal', async () => {
    expect(await chooseRole(true, undefined, io(['']))).toBe('user');
    expect(await chooseRole(true, undefined, io(['Y']))).toBe('admin');
    const t = io(['maybe', 'yes']);
    expect(await chooseRole(true, undefined, t)).toBe('admin');
    expect(t.asked).toHaveLength(2);
  });

  it('fails instead of asking again on piped input', async () => {
    await expect(chooseRole(true, undefined, io(['maybe'], false))).rejects.toThrow(/Answer y or n/);
  });
});

describe('parseYesNo', () => {
  it.each([
    ['y', true],
    ['YES', true],
    [' n ', false],
    ['no', false],
    ['', false],
    ['nope', null],
  ])('%j → %j', (answer, expected) => {
    expect(parseYesNo(answer, false)).toBe(expected);
  });
});
