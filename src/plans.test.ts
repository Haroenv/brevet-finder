import { describe, expect, test } from 'bun:test';
import { buildObjectIDOrPreviousFilter, migratePlans } from './plans';

describe('migratePlans', () => {
  test('moves a plan to the record replacing it', () => {
    expect(
      migratePlans({ old: 'interested', other: 'committed' }, [
        { objectID: 'new', previousObjectIDs: ['old'] },
      ]),
    ).toEqual({ new: 'interested', other: 'committed' });
  });

  test('keeps committed when both have a plan', () => {
    const redirects = [{ objectID: 'new', previousObjectIDs: ['old'] }];
    expect(migratePlans({ old: 'committed', new: 'interested' }, redirects)).toEqual({
      new: 'committed',
    });
    expect(migratePlans({ old: 'interested', new: 'committed' }, redirects)).toEqual({
      new: 'committed',
    });
  });
});

describe('buildObjectIDOrPreviousFilter', () => {
  test('escapes quotes', () => {
    expect(buildObjectIDOrPreviousFilter('a"b')).toBe(
      'objectID:"a\\"b" OR previousObjectIDs:"a\\"b"',
    );
  });
});
