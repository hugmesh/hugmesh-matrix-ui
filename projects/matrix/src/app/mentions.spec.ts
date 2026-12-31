import { mentionAt, mentionedIn } from './mentions';

describe('mentions', () => {
  it('finds the "@" being typed, not an e-mail address', () => {
    expect(mentionAt('hi @ni', 6)).toEqual({ start: 3, query: 'ni' });
    expect(mentionAt('hi @ni there', 6)).toEqual({ start: 3, query: 'ni' });
    expect(mentionAt('a@b', 3)).toBeNull();
    expect(mentionAt('hi', 2)).toBeNull();
  });

  it('keeps "@Ann" and "@Anna" apart', () => {
    const picked = [{ userId: '@ann:x', name: 'Ann' }, { userId: '@anna:x', name: 'Anna' }];
    expect(mentionedIn('@Anna hi', picked)).toEqual(['@anna:x']);
    expect(mentionedIn('@Ann and @Anna', picked).sort()).toEqual(['@ann:x', '@anna:x']);
  });
});
