import { describe, expect, test } from 'bun:test';
import type { Brevet } from '../types';
import { relaxedEventKey } from './merge';
import { findReplacement } from './orphans';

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

const replacement = (orphan: Brevet, exported: Brevet[]) =>
  findReplacement(orphan, Map.groupBy(exported, relaxedEventKey))?.objectID;

describe('findReplacement', () => {
  test('same city', () => {
    expect(
      replacement(brevet({ objectID: 'old', city: 'Kawasaki' }), [
        brevet({ objectID: 'new', city: 'Kawasaki' }),
        brevet({ objectID: 'other', city: 'Tokyo' }),
      ]),
    ).toBe('new');
  });

  test('same city exported twice', () => {
    expect(
      replacement(brevet({ objectID: 'old', city: 'Kawasaki' }), [
        brevet({ objectID: 'a', city: 'Kawasaki' }),
        brevet({ objectID: 'b', city: 'Kawasaki' }),
      ]),
    ).toBeUndefined();
  });

  test('no city, other organiser', () => {
    expect(
      replacement(brevet({ objectID: 'old', club: 'A' }), [brevet({ objectID: 'new', club: 'B' })]),
    ).toBeUndefined();
  });

  test('no city, same organiser', () => {
    expect(
      replacement(brevet({ objectID: 'old', club: 'Singapore Randonneurs' }), [
        brevet({ objectID: 'new', club: 'Singapore Randonneurs' }),
      ]),
    ).toBe('new');
  });

  test('renamed start, same organiser and name', () => {
    expect(
      replacement(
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
    ).toBe('new');
  });

  test('same umbrella organiser, other city', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', country: 'USA', city: 'San Diego', name: 'Ursa Minor', club: 'RUSA' }),
        [brevet({ objectID: 'new', country: 'USA', city: 'Seattle', club: 'RUSA' })],
      ),
    ).toBeUndefined();
  });

  test('nothing on that day', () => {
    expect(replacement(brevet({ objectID: 'old', city: 'Reno' }), [])).toBeUndefined();
  });
});
