import { prepareTestDatabase, prepareTestRedis } from './prepare-database.ts';
import { testDatabaseUrl, testRedisUrl } from './test-database.ts';

/**
 * Runs once, before any integration test file, outside the test workers. It refuses to touch a database whose
 * name doesn't end in "_test", then drops everything and applies every migration from scratch. So tests always
 * run against exactly the current migrations, and every run proves that these work on an empty database.
 */
export default async function setup(): Promise<void> {
  await prepareTestRedis(testRedisUrl);
  await prepareTestDatabase(testDatabaseUrl);
}
