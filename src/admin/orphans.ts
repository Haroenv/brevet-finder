import type { Brevet } from '../types';
import { tokenize } from './enrich-clubs';
import { relaxedEventKey, sameOrganiser } from './merge';
import { normalize } from './normalize';

function sameRide(orphan: Brevet, candidate: Brevet) {
  if (normalize(orphan.city) && normalize(orphan.city) === normalize(candidate.city)) return true;

  // Organisers can be federations running several rides on the same day
  // (RUSA, Randonneurs.be), so they also need to agree on the name or city.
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
 * The exported record replacing an upcoming record the export no longer
 * produces, only if exactly one exported ride on that day is the same ride.
 */
export function findReplacement(
  orphan: Brevet,
  exportedByDay: Map<string, Brevet[]>,
): Brevet | undefined {
  const candidates = exportedByDay.get(relaxedEventKey(orphan)) || [];
  const matches = candidates.filter((c) => sameRide(orphan, c));
  return matches.length === 1 ? matches[0] : undefined;
}
