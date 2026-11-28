import { describe, expect, test } from 'bun:test';
import { buildObjectIDOrPreviousFilter, migratePlans } from './plans';

describe('migratePlans', () => {
  test('moves a plan from a deleted duplicate to its replacement', () => {
    expect(
      migratePlans({ old: 'interested', other: 'committed' }, [
        { objectID: 'new', previousObjectIDs: ['old'] },
      ]),
    ).toEqual({ new: 'interested', other: 'committed' });
  });

  test('keeps the strongest status when both have a plan', () => {
    expect(
      migratePlans({ old: 'committed', new: 'interested' }, [
        { objectID: 'new', previousObjectIDs: ['old'] },
      ]),
    ).toEqual({ new: 'committed' });
    expect(
      migratePlans({ old: 'interested', new: 'committed' }, [
        { objectID: 'new', previousObjectIDs: ['old'] },
      ]),
    ).toEqual({ new: 'committed' });
  });

  test('returns the same object when nothing changes', () => {
    const plans = { a: 'interested' as const };
    expect(migratePlans(plans, [{ objectID: 'b', previousObjectIDs: ['c'] }])).toBe(plans);
  });
});

describe('buildObjectIDOrPreviousFilter', () => {
  test('escapes quotes', () => {
    expect(buildObjectIDOrPreviousFilter('a"b')).toBe(
      'objectID:"a\\"b" OR previousObjectIDs:"a\\"b"',
    );
  });
});
