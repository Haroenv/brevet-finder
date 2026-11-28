import { describe, expect, test } from 'bun:test';
import type { Brevet } from '../types';
import { classifyOrphans } from './orphans';

function brevet(fields: Partial<Brevet> & { objectID: string }): Brevet {
  return {
    date: '02/01/2027',
    dateNumber: 20270102,
    distance: 200,
    country: 'Ireland',
    city: '',
    club: '',
    meta: {},
    ...fields,
  } as Brevet;
}

const classify = (orphan: Brevet, exported: Brevet[]) => {
  const [result] = classifyOrphans([orphan], exported);
  return { reason: result.reason, replacement: result.replacement?.objectID };
};

describe('classifyOrphans', () => {
  test('same date, distance, country and city: deleted, replaced by the new ID', () => {
    expect(
      classify(brevet({ objectID: 'old', city: 'Kawasaki' }), [
        brevet({ objectID: 'new', city: 'Kawasaki' }),
        brevet({ objectID: 'other', city: 'Tokyo' }),
      ]),
    ).toEqual({ reason: 'same-event', replacement: 'new' });
  });

  test('same event exported twice: kept, unclear which one replaces it', () => {
    expect(
      classify(brevet({ objectID: 'old', city: 'Kawasaki' }), [
        brevet({ objectID: 'a', city: 'Kawasaki' }),
        brevet({ objectID: 'b', city: 'Kawasaki' }),
      ]).reason,
    ).toBe('ambiguous');
  });

  test('no city and no shared organiser: kept, even if there is one ride that day', () => {
    expect(
      classify(brevet({ objectID: 'old', club: 'A' }), [brevet({ objectID: 'new', club: 'B' })])
        .reason,
    ).toBe('unmatched');
  });

  test('no city, same organiser: deleted', () => {
    expect(
      classify(brevet({ objectID: 'old', club: 'Singapore Randonneurs' }), [
        brevet({ objectID: 'new', club: 'Singapore Randonneurs' }),
      ]),
    ).toEqual({ reason: 'same-event', replacement: 'new' });
  });

  test('renamed start, same organiser and ride name: deleted', () => {
    expect(
      classify(
        brevet({ objectID: 'old', city: 'TBC', name: 'Temporary Fever Hospital 200', club: 'Audax Ireland' }),
        [
          brevet({
            objectID: 'new',
            city: 'Whitehall Church, Dublin 9',
            name: 'Temporary Fever Hospital 200',
            club: 'Audax Ireland',
          }),
        ],
      ),
    ).toEqual({ reason: 'same-organiser', replacement: 'new' });
  });

  test('umbrella organiser with a ride in another city: kept', () => {
    expect(
      classify(
        brevet({ objectID: 'old', country: 'USA', city: 'San Diego', name: 'Ursa Minor', club: 'RUSA' }),
        [brevet({ objectID: 'new', country: 'USA', city: 'Seattle', club: 'RUSA' })],
      ).reason,
    ).toBe('unmatched');
  });

  test('nothing on that day: kept', () => {
    expect(classify(brevet({ objectID: 'old', city: 'Reno' }), []).reason).toBe('unmatched');
  });
});
