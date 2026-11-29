import algoliasearch from 'algoliasearch';
import type { Brevet } from '../types';
import { dateToNum } from '../date';
import { relaxedEventKey } from './merge';
import { findReplacement } from './orphans';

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

if (!DRY_RUN) {
  await index.partialUpdateObjects(data, { createIfNotExists: true }).wait();
}

// Upcoming records the export no longer produces whose objectID changed.
// Others are kept, since sources don't say whether a ride was cancelled.
const exportedIDs = new Set(data.map((b) => b.objectID));
const exportedByDay = Map.groupBy(data, relaxedEventKey);
const duplicates: { orphan: Brevet; replacement: Brevet }[] = [];
await index.browseObjects<Brevet>({
  numericFilters: [`dateNumber>=${dateToNum(new Date())}`],
  batch: (objects) => {
    for (const orphan of objects) {
      if (exportedIDs.has(orphan.objectID)) continue;
      const replacement = findReplacement(orphan, exportedByDay);
      if (replacement) duplicates.push({ orphan, replacement });
    }
  },
});

// to restore with `saveObjects` if needed
await Bun.write('deleted.json', JSON.stringify(duplicates.map((d) => d.orphan), null, 2));

if (!DRY_RUN) {
  // keep old objectIDs, so saved plans and shared links can be redirected
  await index
    .partialUpdateObjects(
      duplicates.flatMap(({ orphan, replacement }) =>
        [orphan.objectID, ...(orphan.previousObjectIDs || [])].map((id) => ({
          objectID: replacement.objectID,
          previousObjectIDs: { _operation: 'AddUnique', value: id },
        })),
      ),
    )
    .wait();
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
