import type { Brevet } from '../types';
import { tokenize } from './enrich-clubs';
import { eventKey, relaxedEventKey, sameOrganiser } from './merge';

export type OrphanReason = 'same-event' | 'same-organiser' | 'ambiguous' | 'unmatched';

export type OrphanClassification = {
  reason: OrphanReason;
  orphan: Brevet;
  /** the exported record that replaces the orphan, only set when it's deleted */
  replacement?: Brevet;
  /** exported rides on the same date, distance and country, for reporting */
  candidates: Brevet[];
};

export const REASONS: Record<OrphanReason, string> = {
  'same-event':
    'deleted: exported again with the same date, distance, country and city (and organiser, if there is no city), but a different objectID',
  'same-organiser':
    'deleted: exported again with the same date, distance, country and organiser, and a matching name or city',
  ambiguous: 'kept: several exported rides could be the same, so it is unclear which one replaces it',
  unmatched:
    'kept: no exported ride on that day is provably the same (possibly removed from the source, or changed)',
};

export const isDeleted = (reason: OrphanReason) =>
  reason === 'same-event' || reason === 'same-organiser';

/**
 * Organisers are often umbrella federations (RUSA, Randonneurs.be) running
 * several rides on the same day, so a shared organiser alone isn't proof.
 * The orphan must also have no city of its own, or agree on the name (one
 * name's words all appear in the other) or on a distinctive word of the city.
 */
function provablySame(orphan: Brevet, candidate: Brevet) {
  if (!sameOrganiser(orphan, candidate)) return false;
  const orphanCity = tokenize(orphan.city || '');
  if (orphanCity.size === 0) return true;
  const a = tokenize(orphan.name || '');
  const b = tokenize(candidate.name || '');
  if (a.size && b.size) {
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    if ([...small].every((t) => large.has(t))) return true;
  }
  const candidateCity = tokenize(candidate.city || '');
  return [...orphanCity].some((t) => t.length >= 4 && candidateCity.has(t));
}

/**
 * An orphan is an upcoming record in the index that the export didn't
 * produce. Sources don't say whether a ride was cancelled, so an orphan is
 * only deleted when exactly one exported record is provably the same ride
 * (its objectID changed). Everything else is kept.
 */
export function classifyOrphans(orphans: Brevet[], exported: Brevet[]): OrphanClassification[] {
  const byRelaxedKey = Map.groupBy(exported, relaxedEventKey);

  return orphans.map((orphan) => {
    const candidates = byRelaxedKey.get(relaxedEventKey(orphan)) || [];
    const hasCity = tokenize(orphan.city || '').size > 0;

    // without a city, the event key is only date, distance and country
    const sameEvent = candidates.filter(
      (c) => eventKey(c) === eventKey(orphan) && (hasCity || sameOrganiser(orphan, c)),
    );
    if (sameEvent.length === 1) {
      return { reason: 'same-event', orphan, replacement: sameEvent[0], candidates };
    }
    if (sameEvent.length > 1) {
      return { reason: 'ambiguous', orphan, candidates };
    }

    const sameOrg = candidates.filter((c) => provablySame(orphan, c));
    if (sameOrg.length === 1) {
      return { reason: 'same-organiser', orphan, replacement: sameOrg[0], candidates };
    }
    if (sameOrg.length > 1) {
      return { reason: 'ambiguous', orphan, candidates };
    }
    return { reason: 'unmatched', orphan, candidates };
  });
}
