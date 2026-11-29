import type { Brevet } from '../types';
import { distanceBucket, normalize, normalizeCountry } from './normalize';
import { tokenize } from './enrich-clubs';

/**
 * Strict match key: same calendar date, same distance bucket, same country, same city.
 * Two records sharing this key are very likely the same real event.
 */
export function eventKey(b: Brevet): string {
  return [
    b.date,
    distanceBucket(b.distance),
    normalizeCountry(b.country),
    normalize(b.city),
  ].join('|');
}

/**
 * Relaxed key: drops the city. Used only as a fallback for sparse records
 * (no city info). Even then, the safety gate must confirm before merging.
 */
export function relaxedEventKey(b: Brevet): string {
  return [
    b.date,
    distanceBucket(b.distance),
    normalizeCountry(b.country),
  ].join('|');
}

// Words that say nothing about which ride it is ("BRM 200", "Populaire 100km").
const GENERIC_NAME_WORDS = new Set([
  'brm', 'brevet', 'brevets', 'populaire', 'permanent', 'fleche', 'fleches',
  'km', 'k', 'the', 'of', 'en', 'du', 'van', 'het', 'der', 'den',
]);

/** Words of the name that identify the ride, without the words of `noise`. */
export function distinctiveName(b: Brevet, noise: Array<string | undefined>): Set<string> {
  // some sources put the ride name in the club field too
  const skip = new Set(
    noise.filter((n) => normalize(n) !== normalize(b.name)).flatMap((n) => [...tokenize(n || '')]),
  );
  return new Set(
    [...tokenize(b.name || '')].filter(
      (t) => !GENERIC_NAME_WORDS.has(t) && !skip.has(t) && !/^\d+(k|km)?$/.test(t),
    ),
  );
}

/**
 * Can two records be the same ride? Not when their distances differ by more
 * than 10%, or both have a distinctive name and neither name contains the
 * other ("Motegi R-2" and "Motegi L-2" are different rides).
 */
export function compatibleRides(a: Brevet, b: Brevet): boolean {
  if (a.distance && b.distance) {
    if (Math.abs(a.distance - b.distance) > 0.1 * Math.max(a.distance, b.distance)) return false;
  }
  const noise = [a.club, b.club, a.city, b.city];
  const na = distinctiveName(a, noise);
  const nb = distinctiveName(b, noise);
  if (na.size === 0 || nb.size === 0) return true;
  const [small, large] = na.size <= nb.size ? [na, nb] : [nb, na];
  return [...small].every((t) => large.has(t));
}

/**
 * How "rich" is a record? Used to break ties when picking the merge winner.
 * Source-agnostic: it's about the data, not where it came from.
 */
export function dataQualityScore(b: Brevet): number {
  let score = 0;
  if (b.name && b.name.trim()) score++;
  if (b.club && b.club.trim()) score++;
  if (b.city && b.city.trim()) score++;
  if (b.region && b.region.trim()) score++;
  if (b.department && b.department.trim()) score++;
  if (b.mail && b.mail.trim()) score++;
  if (b.site && b.site.trim()) score++;
  if (b.status && b.status.trim()) score++;
  if (b.ascent && b.ascent > 0) score++;
  if (b._geoloc?.[0]?.lat && b._geoloc?.[0]?.lng) score++;
  if (b.map && b.map.length > 0) score += b.map.length;
  return score;
}

/**
 * Deterministic winner: most data, then has geoloc, then objectID lex.
 */
export function pickWinner(cluster: Brevet[]): Brevet {
  if (cluster.length === 1) return cluster[0];
  return [...cluster].sort((a, b) => {
    const sa = dataQualityScore(a);
    const sb = dataQualityScore(b);
    if (sa !== sb) return sb - sa;
    const ga = a._geoloc?.[0]?.lat ? 1 : 0;
    const gb = b._geoloc?.[0]?.lat ? 1 : 0;
    if (ga !== gb) return gb - ga;
    return a.objectID.localeCompare(b.objectID);
  })[0];
}

const isEmptyStr = (v: unknown) => !v || (typeof v === 'string' && !v.trim());
const isEmptyNum = (v: unknown) => v === undefined || v === null || v === 0;
const isEmptyArr = (v: unknown) => !Array.isArray(v) || v.length === 0;

/**
 * Per-field merge strategy. The default for any new schema field is `firstNonEmpty`,
 * which means adding a field requires no code change here — but if you want a
 * smarter rule (longest string, max number, union of arrays) add it explicitly.
 */
type Strategy =
  | { type: 'firstNonEmpty' }    // winner's value, else first non-empty other
  | { type: 'longestString' }    // longest non-empty string across cluster
  | { type: 'maxNumber' }        // max of positive values
  | { type: 'unionArray' }       // dedup union of array values
  | { type: 'firstGeoloc' }      // first non-empty _geoloc
  | { type: 'keepWinner' };      // identity — winner's value, never override

const STRATEGIES: Record<keyof Brevet, Strategy> = {
  objectID: { type: 'keepWinner' },
  date: { type: 'keepWinner' },
  dateNumber: { type: 'keepWinner' },
  distance: { type: 'keepWinner' },
  country: { type: 'keepWinner' },
  meta: { type: 'keepWinner' },

  name: { type: 'longestString' },
  displayTitle: { type: 'longestString' },
  club: { type: 'longestString' },
  city: { type: 'firstNonEmpty' },
  region: { type: 'firstNonEmpty' },
  department: { type: 'firstNonEmpty' },
  mail: { type: 'firstNonEmpty' },
  site: { type: 'firstNonEmpty' },
  status: { type: 'firstNonEmpty' },
  time: { type: 'firstNonEmpty' },

  ascent: { type: 'maxNumber' },
  map: { type: 'unionArray' },
  previousObjectIDs: { type: 'unionArray' },
  _geoloc: { type: 'firstGeoloc' },
};

function applyStrategy<K extends keyof Brevet>(
  key: K,
  winner: Brevet,
  others: Brevet[],
  strategy: Strategy,
): Brevet[K] {
  const all = [winner, ...others];
  switch (strategy.type) {
    case 'keepWinner':
      return winner[key];

    case 'firstNonEmpty': {
      for (const r of all) {
        if (!isEmptyStr(r[key])) return r[key];
      }
      return winner[key];
    }

    case 'longestString': {
      let best = winner[key] as unknown as string | undefined;
      let bestLen = best && typeof best === 'string' ? best.trim().length : 0;
      for (const r of others) {
        const v = r[key] as unknown as string | undefined;
        if (v && typeof v === 'string' && v.trim().length > bestLen) {
          best = v;
          bestLen = v.trim().length;
        }
      }
      return best as Brevet[K];
    }

    case 'maxNumber': {
      let best = isEmptyNum(winner[key]) ? undefined : (winner[key] as unknown as number);
      for (const r of others) {
        const v = r[key] as unknown as number | undefined;
        if (!isEmptyNum(v) && (best === undefined || (v as number) > best)) {
          best = v;
        }
      }
      return best as Brevet[K];
    }

    case 'unionArray': {
      const out = new Set<unknown>();
      for (const r of all) {
        const v = r[key] as unknown;
        if (Array.isArray(v)) for (const item of v) out.add(item);
      }
      const arr = [...out];
      return (arr.length > 0 ? arr : undefined) as Brevet[K];
    }

    case 'firstGeoloc': {
      for (const r of all) {
        const g = (r as any)._geoloc?.[0];
        if (g?.lat && g?.lng) return (r as any)._geoloc;
      }
      return winner[key];
    }
  }
}

/**
 * Merge a cluster of records into one. Winner is picked by data quality;
 * fields are then merged according to STRATEGIES.
 */
export function mergeCluster(cluster: Brevet[]): Brevet {
  if (cluster.length === 1) return cluster[0];
  const winner = pickWinner(cluster);
  const others = cluster.filter((r) => r !== winner);
  const merged: Brevet = { ...winner };

  const seen = new Set<string>();
  for (const r of cluster) {
    for (const k of Object.keys(r)) {
      if (seen.has(k)) continue;
      seen.add(k);
      const strategy = STRATEGIES[k as keyof Brevet] ?? { type: 'firstNonEmpty' };
      (merged as any)[k] = applyStrategy(k as keyof Brevet, winner, others, strategy);
    }
  }

  merged.previousObjectIDs = [
    ...new Set(
      cluster.flatMap((r) => [r.objectID, ...(r.previousObjectIDs || [])]),
    ),
  ].filter((id) => id !== winner.objectID);

  return merged;
}

/**
 * Is the cluster safe to merge?
 *
 * Rule: members must already share the event-identifying dimensions (date, distance,
 * country) — they're clustered by `eventKey`, so this is implicit. On top of that,
 * either:
 *   - all members share a non-empty normalized city (strong match), OR
 *   - all cities empty AND members share a non-empty club, mail, or site (weak match)
 *
 * Otherwise members are different events that happen to share key dimensions; keep them
 * apart even if it means visible duplicates.
 *
 * Returns `{ safe, reason }` so the caller can log why a merge was/wasn't done.
 */
export function isSafeToMerge(cluster: Brevet[]): { safe: boolean; reason: string } {
  if (cluster.length <= 1) return { safe: true, reason: 'single' };

  if (!cluster.every((a) => cluster.every((b) => compatibleRides(a, b)))) {
    return { safe: false, reason: 'conflicting names or distances' };
  }

  const cities = new Set(cluster.map((b) => normalize(b.city)).filter(Boolean));
  if (cities.size > 1) {
    return { safe: false, reason: `${cities.size} distinct cities` };
  }
  if (cities.size === 1) {
    return { safe: true, reason: 'shared city' };
  }

  // All cities empty: need a strong shared identifier. `site` is intentionally
  // excluded because it's often a federation/umbrella domain (e.g.
  // randonneurs.bc.ca) shared across unrelated events.
  const clubs = new Set(cluster.map((b) => normalize(b.club)).filter(Boolean));
  if (clubs.size === 1) return { safe: true, reason: 'empty city, shared club' };

  const mails = new Set(cluster.map((b) => normalize(b.mail)).filter(Boolean));
  if (mails.size === 1) return { safe: true, reason: 'empty city, shared mail' };

  return { safe: false, reason: 'empty city, no shared identifier' };
}

export type MergeReport = {
  records: Brevet[];
  clusters: Array<{
    key: string;
    winner: Brevet;
    losers: Brevet[];
    reason: string;
  }>;
  ambiguous: Array<{
    key: string;
    members: Brevet[];
    reason: string;
  }>;
};

/**
 * Cluster records by `eventKey`, then for each cluster either merge (safe) or keep
 * separate (ambiguous). No records are dropped: each input record either survives as
 * the winner of its cluster or as a separate unmerged record.
 */
export function mergeRecords(records: Brevet[]): MergeReport {
  const clusters = new Map<string, Brevet[]>();
  for (const r of records) {
    const key = eventKey(r);
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key)!.push(r);
  }

  const out: Brevet[] = [];
  const merged: MergeReport['clusters'] = [];
  const ambiguous: MergeReport['ambiguous'] = [];

  for (const [key, cluster] of clusters) {
    if (cluster.length === 1) {
      out.push(cluster[0]);
      continue;
    }
    const safety = isSafeToMerge(cluster);
    if (safety.safe) {
      const winner = pickWinner(cluster);
      const losers = cluster.filter((r) => r !== winner);
      const mergedRecord = mergeCluster(cluster);
      out.push(mergedRecord);
      merged.push({ key, winner: mergedRecord, losers, reason: safety.reason });
    } else {
      out.push(...cluster);
      ambiguous.push({ key, members: cluster, reason: safety.reason });
    }
  }

  return attachCityless({ records: out, clusters: merged, ambiguous });
}

/**
 * Club names from different sources are often a short and a long form of the
 * same name ("BLU DI MARE" vs "BLU DI MARE CIRCOLO PARASIO ASD"). Compatible
 * when the distinctive words of one are all part of the other.
 */
function clubsCompatible(a: string, b: string): boolean {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 || tb.size === 0) return false;
  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  return [...small].every((t) => large.has(t));
}

/**
 * Does a record without a city describe the same event as one with a city on
 * the same date, distance and country? Requires a shared organiser: club
 * name, mail or site. Conflicting club names always veto, so an umbrella
 * site or mail shared by different clubs can't link them.
 */
export function sameOrganiser(a: Brevet, b: Brevet): boolean {
  if (tokenize(a.club || '').size && tokenize(b.club || '').size) {
    return clubsCompatible(a.club, b.club);
  }
  const same = (x?: string, y?: string) => !!normalize(x) && normalize(x) === normalize(y);
  return same(a.mail, b.mail) || same(a.site, b.site);
}

/**
 * Some sources list rides without a start city, so they never share an
 * `eventKey` with the same ride from a source that has it. Merge a cityless
 * record into a record with a city only if it's unambiguous both ways: exactly
 * one same-day candidate has the same organiser, and every cityless record
 * claiming that candidate has the same organiser as the others. Several rides on the same day in different cities
 * are common, so without a shared organiser records are kept apart.
 */
function attachCityless(report: MergeReport): MergeReport {
  const withCity = Map.groupBy(
    report.records.filter((r) => normalize(r.city)),
    relaxedEventKey,
  );

  const claims = new Map<Brevet, Brevet[]>();
  for (const record of report.records) {
    if (normalize(record.city)) continue;
    const candidates = (withCity.get(relaxedEventKey(record)) || []).filter(
      (c) => sameOrganiser(record, c) && compatibleRides(record, c),
    );
    if (candidates.length !== 1) continue;
    claims.set(candidates[0], [...(claims.get(candidates[0]) || []), record]);
  }

  const replaced = new Map<Brevet, Brevet>();
  const absorbed = new Set<Brevet>();
  for (const [candidate, cityless] of claims) {
    // several claims are fine when they're copies of each other (a source
    // listing the same ride twice), not when they're different organisers
    if (!cityless.every((r) => cityless.every((o) => sameOrganiser(r, o) && compatibleRides(r, o)))) continue;
    const group = [candidate, ...cityless];
    const winner = pickWinner(group);
    const mergedRecord = mergeCluster(group);
    replaced.set(candidate, mergedRecord);
    for (const r of cityless) absorbed.add(r);
    report.clusters.push({
      key: relaxedEventKey(candidate),
      winner: mergedRecord,
      losers: group.filter((r) => r !== winner),
      reason: 'cityless, same organiser',
    });
  }

  return {
    ...report,
    records: report.records
      .filter((r) => !absorbed.has(r))
      .map((r) => replaced.get(r) || r),
  };
}
