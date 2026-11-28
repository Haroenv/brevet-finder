// End-to-end test of the deletion in import.ts, against a copy of the index.
// ALGOLIA_TEST_KEY must only allow the test index, so nothing here (or the
// import run with it) can write to brevets.
// Usage: bun scripts/test-deletion.ts setup|verify|restore|cleanup
import algoliasearch from 'algoliasearch';
import type { Brevet } from '../src/types';

const { ALGOLIA_APP = '', ALGOLIA_WRITE = '', ALGOLIA_TEST_KEY = '' } = process.env;
if (!ALGOLIA_TEST_KEY) throw new Error('Missing ALGOLIA_TEST_KEY');
const TEST_INDEX = 'brevets_deletion_test';
const index = algoliasearch(ALGOLIA_APP, ALGOLIA_TEST_KEY).initIndex(TEST_INDEX);

const count = async () => (await index.search('', { hitsPerPage: 0 })).nbHits;

switch (process.argv[2]) {
  case 'setup': {
    const source = algoliasearch(ALGOLIA_APP, ALGOLIA_WRITE).initIndex('brevets');
    const records: Brevet[] = [];
    await source.browseObjects<Brevet>({ batch: (objects) => records.push(...objects) });
    await index.setSettings(await source.getSettings()).wait();
    await index.clearObjects().wait();
    await index.saveObjects(records).wait();
    console.log(`copied ${records.length} records from brevets -> ${TEST_INDEX}: ${await count()}`);
    break;
  }
  case 'verify': {
    const report = await Bun.file('orphans.json').json();
    const deleted = report.filter((r: any) => r.replacement);
    const kept = report.filter((r: any) => !r.replacement);
    const ids = (list: any[]) => list.map((r) => r.orphan.objectID);
    const get = async (objectIDs: string[]) => {
      const out: Array<Brevet | null> = [];
      for (let i = 0; i < objectIDs.length; i += 1000) {
        const { results } = await index.getObjects<Brevet>(objectIDs.slice(i, i + 1000));
        out.push(...(results as Array<Brevet | null>));
      }
      return out;
    };

    const stillThere = (await get(ids(deleted))).filter(Boolean).length;
    const keptMissing = (await get(ids(kept))).filter((r) => !r).length;
    const replacements = await get(deleted.map((r: any) => r.replacement.objectID));
    const notRedirected = deleted.filter(
      (r: any, i: number) => !replacements[i]?.previousObjectIDs?.includes(r.orphan.objectID),
    ).length;
    const settings = await index.getSettings();

    // the query the site runs for saved plans
    const sample = ids(deleted).slice(0, 50);
    const { hits } = await index.search<Brevet>('', {
      filters: sample.map((id: string) => `previousObjectIDs:"${id.replace(/"/g, '\\"')}"`).join(' OR '),
      hitsPerPage: 50,
    });
    const redirected = new Set(hits.flatMap((h) => h.previousObjectIDs || []));

    console.log({
      records: await count(),
      deleted: deleted.length,
      deletedButStillThere: stillThere,
      kept: kept.length,
      keptButMissing: keptMissing,
      replacementsWithoutRedirect: notRedirected,
      facetSetting: settings.attributesForFaceting?.filter((f) => f.includes('previousObjectIDs')),
      planQueryRedirects: `${sample.filter((id: string) => redirected.has(id)).length}/${sample.length}`,
    });
    break;
  }
  case 'restore': {
    const backup: Array<Brevet & { _replacedBy?: string }> = await Bun.file('deleted.json').json();
    const before = await count();
    await index.saveObjects(backup.map(({ _replacedBy, ...record }) => record)).wait();
    console.log(`restored ${backup.length} records: ${before} -> ${await count()}`);
    break;
  }
  case 'cleanup': {
    await index.delete().wait();
    console.log(`deleted ${TEST_INDEX}`);
    break;
  }
}
