import { describe, expect, test } from 'bun:test';
import type { Brevet } from '../types';
import { findReplacement, indexExport } from './orphans';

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
  findReplacement(orphan, indexExport(exported))?.objectID;

describe('findReplacement', () => {
  test('merged into an exported record', () => {
    expect(
      replacement(brevet({ objectID: 'old', city: 'Kawasaki' }), [
        brevet({ objectID: 'new', city: 'Kawasaki', previousObjectIDs: ['old'] }),
        brevet({ objectID: 'other', city: 'Kawasaki' }),
      ]),
    ).toBe('new');
  });

  test('merged into several exported records', () => {
    expect(
      replacement(brevet({ objectID: 'old' }), [
        brevet({ objectID: 'a', previousObjectIDs: ['old'] }),
        brevet({ objectID: 'b', previousObjectIDs: ['old'] }),
      ]),
    ).toBeUndefined();
  });

  test('same city is not enough', () => {
    expect(
      replacement(brevet({ objectID: 'old', city: 'Kawasaki' }), [
        brevet({ objectID: 'new', city: 'Kawasaki' }),
      ]),
    ).toBeUndefined();
  });

  test('same city and organiser, other name', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', country: 'USA', city: 'Twin Cities / Rochester', name: 'Trails to Trails Populaire', club: 'RUSA' }),
        [brevet({ objectID: 'new', country: 'USA', city: 'Twin Cities / Rochester', name: 'Rosemount-Miesville Gravel', club: 'RUSA' })],
      ),
    ).toBeUndefined();
  });

  test('no city, other organiser', () => {
    expect(
      replacement(brevet({ objectID: 'old', club: 'A' }), [brevet({ objectID: 'new', club: 'B' })]),
    ).toBeUndefined();
  });

  test('no city and no name, same organiser', () => {
    expect(
      replacement(brevet({ objectID: 'old', club: 'Singapore Randonneurs' }), [
        brevet({ objectID: 'new', club: 'Singapore Randonneurs' }),
      ]),
    ).toBeUndefined();
  });

  test('name is only the organiser and distance', () => {
    expect(
      replacement(brevet({ objectID: 'old', country: 'Brazil', club: 'Les Gauchos Randonneurs' }), [
        brevet({
          objectID: 'new',
          country: 'Brazil',
          name: 'Les Gauchos Randonneurs - 400km',
          club: 'Les Gauchos Randonneurs',
        }),
      ]),
    ).toBeUndefined();
  });

  test('generic name, other city', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', country: 'Belgium', city: 'Brussel', name: 'BRM 200', club: 'Randonneurs.be' }),
        [brevet({ objectID: 'new', country: 'Belgium', city: 'Middelkerke', name: 'BRM 200', club: 'Randonneurs.be' })],
      ),
    ).toBeUndefined();
  });

  test('moved start, same organiser and name', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', city: 'Galway', name: 'The Literary loop of Galway 200', club: 'Galway Bay CC' }),
        [
          brevet({
            objectID: 'new',
            city: 'University of Galway Dangan Sports Grounds, Galway',
            name: 'Literary Loop of Galway 200/100/50',
            club: 'Galway Bay CC',
          }),
        ],
      ),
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
        [brevet({ objectID: 'new', country: 'USA', city: 'Seattle', name: 'Ursa Major', club: 'RUSA' })],
      ),
    ).toBeUndefined();
  });

  test('federation, different names sharing a city word', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', country: 'USA', city: 'Kansas City', name: 'Flint Hills', club: 'RUSA' }),
        [brevet({ objectID: 'new', country: 'USA', city: 'Salt Lake City', name: 'Antelope Island 200', club: 'RUSA' })],
      ),
    ).toBeUndefined();
  });

  test('names only sharing a destination', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', country: 'Japan', city: 'Kure', name: 'Kure Matsuyama', club: 'Audax Randonneurs Hiroshima' }),
        [brevet({ objectID: 'new', country: 'Japan', city: 'Okayama', name: 'Okayama Matsuyama', club: 'Audax Randonneurs Hiroshima' })],
      ),
    ).toBeUndefined();
  });

  test('same name, other distance option', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', distance: 100, name: 'Jack Hackett 200/100', club: 'Audax Ireland' }),
        [brevet({ objectID: 'new', distance: 120, name: 'Jack Hackett 200/120/50', club: 'Audax Ireland' })],
      ),
    ).toBeUndefined();
  });

  test('same objectID now used by another ride', () => {
    expect(
      replacement(brevet({ objectID: 'old', city: 'Leuven', name: 'Surprise, Surprise', club: 'Randonneurs.be' }), [
        brevet({ objectID: 'new', city: 'Leuven', name: 'In Vinculo Pacis', club: 'Randonneurs.be', previousObjectIDs: ['old'] }),
      ]),
    ).toBeUndefined();
  });

  test('club field holding the ride name', () => {
    expect(
      replacement(
        brevet({ objectID: 'old', country: 'Italy', city: 'Finale Ligure (SV)', name: 'Dal Mare alle Alpi Extreme', club: 'Dal Mare alle Alpi Extreme' }),
        [
          brevet({
            objectID: 'new',
            country: 'Italy',
            city: 'Finale Ligure (SV)',
            name: 'Randonnée città di Finale Ligure',
            club: 'BLU DI MARE',
            previousObjectIDs: ['old'],
          }),
        ],
      ),
    ).toBeUndefined();
  });

  test('nothing on that day', () => {
    expect(replacement(brevet({ objectID: 'old', city: 'Reno' }), [])).toBeUndefined();
  });
});
