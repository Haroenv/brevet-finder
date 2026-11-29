import algoliasearch from 'algoliasearch';
import type { Brevet } from '../types';
import { dateToNum } from '../date';
import { findReplacement, indexExport } from './orphans';

const {
  ALGOLIA_APP = '',
  ALGOLIA_WRITE = '',
  ALGOLIA_INDEX = 'brevets',
  GITHUB_STEP_SUMMARY = '',
  DRY_RUN = '',
} = process.env;
if (!ALGOLIA_APP) {
  throw new Error('Missing ALGOLIA_APP env variable');
}
if (!ALGOLIA_WRITE) {
  throw new Error('Missing ALGOLIA_WRITE env variable');
}

const data = (await Bun.file('brevets.json').json()) as Brevet[];

const client = algoliasearch(ALGOLIA_APP, ALGOLIA_WRITE);
const index = client.initIndex(ALGOLIA_INDEX);

// Upcoming records the export no longer produces whose objectID changed.
// Others are kept, since sources don't say whether a ride was cancelled.
const today = dateToNum(new Date());
const exportedIDs = new Set(data.map((b) => b.objectID));
const exportIndex = indexExport(data);
const indexedPreviousIDs = new Map<string, string[]>();
const duplicates: { orphan: Brevet; replacement: Brevet }[] = [];
await index.browseObjects<Brevet>({
  batch: (objects) => {
    for (const object of objects) {
      if (object.previousObjectIDs?.length) {
        indexedPreviousIDs.set(object.objectID, object.previousObjectIDs);
      }
      if (exportedIDs.has(object.objectID) || object.dateNumber < today) continue;
      const replacement = findReplacement(object, exportIndex);
      if (replacement) duplicates.push({ orphan: object, replacement });
    }
  },
});

// to restore with `saveObjects` if needed
await Bun.write('deleted.json', JSON.stringify(duplicates.map((d) => d.orphan), null, 2));

// Keep old objectIDs, so saved plans and shared links can be redirected.
// Written in full rather than appended, so IDs that are exported again
// (after a merge was undone) stop redirecting.
const deletedIDs = Map.groupBy(duplicates, (d) => d.replacement.objectID);
const records = data.map((b) => ({
  ...b,
  previousObjectIDs: [
    ...new Set([
      ...(indexedPreviousIDs.get(b.objectID) || []),
      ...(b.previousObjectIDs || []),
      ...(deletedIDs.get(b.objectID) || []).flatMap(({ orphan }) => [
        orphan.objectID,
        ...(indexedPreviousIDs.get(orphan.objectID) || []),
      ]),
    ]),
  ].filter((id) => !exportedIDs.has(id)),
}));

if (!DRY_RUN) {
  await index.partialUpdateObjects(records, { createIfNotExists: true }).wait();
  await index.deleteObjects(duplicates.map((d) => d.orphan.objectID)).wait();
}

const describe = (b: Brevet) =>
  `${b.objectID} (${[b.date, b.distance && `${b.distance}km`, b.name, b.city].filter(Boolean).join(', ')})`;
const summary = [
  `${DRY_RUN ? 'Dry run: would index' : 'Indexed'} ${data.length} brevets into ${ALGOLIA_INDEX}`,
  `${DRY_RUN ? 'Would delete' : 'Deleted'} ${duplicates.length} duplicates:`,
  ...duplicates.map(({ orphan, replacement }) => `- ${describe(orphan)} → ${describe(replacement)}`),
].join('\n');

if (GITHUB_STEP_SUMMARY) {
  await Bun.write(GITHUB_STEP_SUMMARY, summary);
} else {
  console.log(summary);
}
