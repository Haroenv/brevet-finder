import type { Brevet } from '../types';
import { compatibleRides, distinctiveName, relaxedEventKey, sameOrganiser } from './merge';

export type ExportIndex = {
  byDay: Map<string, Brevet[]>;
  byPreviousID: Map<string, Brevet[]>;
};

export function indexExport(exported: Brevet[]): ExportIndex {
  const byPreviousID = new Map<string, Brevet[]>();
  for (const b of exported) {
    for (const id of b.previousObjectIDs || []) {
      byPreviousID.set(id, [...(byPreviousID.get(id) || []), b]);
    }
  }
  return { byDay: Map.groupBy(exported, relaxedEventKey), byPreviousID };
}

/**
 * Without lineage, only the same organiser and distinctive name on the same
 * day and distance proves it's the same ride. A shared start city doesn't:
 * organisers run several rides from the same city on the same day.
 */
function sameRide(orphan: Brevet, candidate: Brevet) {
  if (!sameOrganiser(orphan, candidate) || !compatibleRides(orphan, candidate)) return false;
  const clubs = [orphan.club, candidate.club];
  const a = distinctiveName(orphan, clubs);
  const b = distinctiveName(candidate, clubs);
  return a.size > 0 && a.size === b.size && [...a].every((t) => b.has(t));
}

/**
 * The exported record replacing an upcoming record the export no longer
 * produces, only when that's provable: the export merged a record with the
 * orphan's objectID into it, or it's the only ride that day with the same
 * organiser and name. objectIDs are mostly derived from date and city, so
 * lineage alone isn't proof: the indexed version must still look like the
 * same ride, or the source may have replaced it with another ride.
 * Anything else is kept, since it could be a real ride.
 */
export function findReplacement(orphan: Brevet, exported: ExportIndex): Brevet | undefined {
  const merged = exported.byPreviousID.get(orphan.objectID) || [];
  if (merged.length) {
    return merged.length === 1 && compatibleRides(orphan, merged[0]) ? merged[0] : undefined;
  }

  const candidates = exported.byDay.get(relaxedEventKey(orphan)) || [];
  const matches = candidates.filter((c) => sameRide(orphan, c));
  return matches.length === 1 ? matches[0] : undefined;
}
