import { describe, expect, test } from 'bun:test';
import type { Brevet } from '../types';
import { mergeRecords } from './merge';

function brevet(fields: Partial<Brevet> & { objectID: string }): Brevet {
  return {
    date: '06/12/2026',
    dateNumber: 20261206,
    distance: 200,
    country: 'Italy',
    city: '',
    ...fields,
  } as Brevet;
}

describe('mergeRecords, records without a city', () => {
  test('merges into the same-day ride of the same club', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'acp', club: 'BLU DI MARE', mail: 'a@example.com' }),
      brevet({ objectID: 'it', club: 'BLU DI MARE CIRCOLO PARASIO ASD', city: 'Finale Ligure (SV)', name: 'Randonnée' }),
      brevet({ objectID: 'other', club: 'RANDAGI PREALPINI', city: 'Somma Lombardo (VA)' }),
    ]);
    expect(records).toHaveLength(2);
    const merged = records.find((r) => r.city === 'Finale Ligure (SV)')!;
    expect(merged.mail).toBe('a@example.com');
    expect(merged.name).toBe('Randonnée');
    expect(merged.previousObjectIDs).toEqual(['acp']);
  });

  test('merges on a shared organiser site when there are no club names', () => {
    const site = 'https://www.audaxitalia.it/index.php?pg=organizzatori&org=255';
    const { records } = mergeRecords([
      brevet({ objectID: 'acp', site }),
      brevet({ objectID: 'it', site, city: 'Finale Ligure (SV)' }),
    ]);
    expect(records).toHaveLength(1);
  });

  test('keeps rides apart without a shared organiser', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'acp', club: 'BLU DI MARE' }),
      brevet({ objectID: 'it', club: 'RANDAGI PREALPINI', city: 'Somma Lombardo (VA)' }),
    ]);
    expect(records).toHaveLength(2);
  });

  test('conflicting club names veto a shared umbrella site', () => {
    const site = 'https://randonneurs.example';
    const { records } = mergeRecords([
      brevet({ objectID: 'a', club: 'Houston Randonneurs', site }),
      brevet({ objectID: 'b', club: 'Seattle International Randonneurs', site, city: 'Seattle' }),
    ]);
    expect(records).toHaveLength(2);
  });

  test('keeps rides apart when the organiser has several rides that day', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'acp', club: 'RUSA' }),
      brevet({ objectID: 'a', club: 'RUSA', city: 'Boulder' }),
      brevet({ objectID: 'b', club: 'RUSA', city: 'Seattle' }),
    ]);
    expect(records).toHaveLength(3);
  });

  test('keeps rides apart when different organisers claim the same ride', () => {
    const site = 'https://example.com/org';
    const { records } = mergeRecords([
      brevet({ objectID: 'x', club: 'PONENTE LIGURE', site }),
      brevet({ objectID: 'y', club: 'MEDITERRANEO', site }),
      brevet({ objectID: 'it', site, city: 'Alassio (SV)' }),
    ]);
    expect(records).toHaveLength(3);
  });

  test('merges copies of the same ride from one organiser', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'x', club: 'BLU DI MARE', mail: 'a@example.com' }),
      brevet({ objectID: 'y', club: 'BLU DI MARE', mail: 'b@example.com' }),
      brevet({ objectID: 'it', club: 'BLU DI MARE', city: 'Finale Ligure (SV)' }),
    ]);
    expect(records).toHaveLength(1);
  });
});

describe('mergeRecords, records with the same city', () => {
  test('merges copies of a ride', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'acp', city: 'Tewkesbury', distance: 200 }),
      brevet({ objectID: 'auk', city: 'Tewkesbury', distance: 204, name: "Mr. Pickwick's January Sale" }),
    ]);
    expect(records).toHaveLength(1);
    expect(records[0].previousObjectIDs).toEqual(['acp']);
  });

  test('keeps rides with unrelated names apart', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'a', city: 'Leuven', name: 'Surprise, Surprise', club: 'Randonneurs.be' }),
      brevet({ objectID: 'b', city: 'Leuven', name: 'In Vinculo Pacis', club: 'Randonneurs.be' }),
    ]);
    expect(records).toHaveLength(2);
  });

  test('keeps rides with names sharing only some words apart', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'a', city: 'Sodegaura', name: 'Motegi 600 R-2' }),
      brevet({ objectID: 'b', city: 'Sodegaura', name: 'Motegi 600 L-2' }),
    ]);
    expect(records).toHaveLength(2);
  });

  test('keeps rides with different distances in the same bucket apart', () => {
    const { records } = mergeRecords([
      brevet({ objectID: 'a', city: 'Nantwich', distance: 150 }),
      brevet({ objectID: 'b', city: 'Nantwich', distance: 100 }),
    ]);
    expect(records).toHaveLength(2);
  });
});
