import algoliasearch from 'algoliasearch';
import type { Brevet } from '../types';
import { dateToNum } from '../date';
import {
  classifyOrphans,
  isDeleted,
  REASONS,
  type OrphanClassification,
  type OrphanReason,
} from './orphans';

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

if (DRY_RUN) {
  console.warn(`DRY_RUN is set, not writing to the ${ALGOLIA_INDEX} index`);
} else {
  await index.partialUpdateObjects(data, { createIfNotExists: true }).wait();
}

// Upcoming records in the index that the export didn't produce. Past rides
// are kept as history, since sources drop them over time.
const exportedIDs = new Set(data.map((b) => b.objectID));
const orphans: Brevet[] = [];
await index.browseObjects<Brevet>({
  numericFilters: [`dateNumber>=${dateToNum(new Date())}`],
  batch: (objects) => {
    for (const object of objects) {
      if (!exportedIDs.has(object.objectID)) orphans.push(object);
    }
  },
});

const report = classifyOrphans(orphans, data);
const toDelete = report.filter((r) => isDeleted(r.reason));

// Full records of everything that gets deleted, to restore with
// `saveObjects` if needed. CI uploads it as an artifact.
await Bun.write(
  'deleted.json',
  JSON.stringify(
    toDelete.map((r) => ({ ...r.orphan, _replacedBy: r.replacement!.objectID })),
    null,
    2,
  ),
);
await Bun.write('orphans.json', JSON.stringify(report, null, 2));

const describe = (b: Brevet) => `${b.objectID} (${[b.name, b.city].filter(Boolean).join(', ')})`;
const countBy = (list: OrphanClassification[]) =>
  Object.entries(Object.groupBy(list, (r) => r.orphan.country || 'unknown'))
    .map(([country, l]) => `${country}: ${l!.length}`)
    .join(', ');

const lines: string[] = [];
for (const [reason, entries] of Object.entries(Object.groupBy(report, (r) => r.reason))) {
  lines.push(`\n### ${reason}: ${entries!.length}\n${REASONS[reason as OrphanReason]}\n`);
  for (const { orphan, replacement, candidates } of entries!.slice(0, 15)) {
    lines.push(`- ${orphan.date} ${orphan.distance}km ${orphan.country}: ${describe(orphan)}`);
    for (const c of replacement ? [replacement] : candidates.slice(0, 3)) {
      lines.push(`    - ${replacement ? 'replaced by' : 'candidate'} ${describe(c)}`);
    }
  }
  if (entries!.length > 15) lines.push(`\n... ${entries!.length - 15} more in orphans.json`);
}
const kept = report.length - toDelete.length;

if (DRY_RUN) {
  lines.push(`\nWould delete ${toDelete.length} duplicate upcoming brevets (${countBy(toDelete)}), keep ${kept}`);
  console.log(lines.join('\n'));
  if (GITHUB_STEP_SUMMARY) {
    await Bun.write(GITHUB_STEP_SUMMARY, `# Dry run\n${lines.join('\n')}\n`);
  }
  process.exit(0);
}

// Saved plans and shared links use objectIDs. Before deleting a duplicate,
// record its ID (and the IDs it replaced itself) on the record replacing it,
// so the site can redirect them.
const settings = await index.getSettings();
const facets = settings.attributesForFaceting || [];
if (!facets.some((f) => f.includes('previousObjectIDs'))) {
  await index
    .setSettings({ attributesForFaceting: [...facets, 'filterOnly(previousObjectIDs)'] })
    .wait();
}
await index
  .partialUpdateObjects(
    toDelete.flatMap(({ orphan, replacement }) =>
      [orphan.objectID, ...(orphan.previousObjectIDs || [])].map((id) => ({
        objectID: replacement!.objectID,
        previousObjectIDs: { _operation: 'AddUnique', value: id },
      })),
    ),
  )
  .wait();
await index.deleteObjects(toDelete.map((r) => r.orphan.objectID)).wait();

const summary = [
  `Indexed ${data.length} brevets`,
  `Deleted ${toDelete.length} duplicate upcoming brevets${toDelete.length ? ` (${countBy(toDelete)})` : ''}`,
  `Kept ${kept} upcoming brevets that are no longer exported, but have no provable duplicate`,
  ...lines,
].join('\n\n');

if (GITHUB_STEP_SUMMARY) {
  await Bun.write(GITHUB_STEP_SUMMARY, summary);
} else {
  console.log(summary);
}
