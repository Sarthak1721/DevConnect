-- Written by hand (a setting, not a schema change). See docs/adr/0030.
--
-- random_page_cost is how expensive Postgres believes it is to read a page out of order, compared with
-- 1 for the next page in the file. The default, 4, describes a spinning disk, and made Postgres read
-- the whole posts table for a common search word although the index is several times faster. 1.1 fits
-- data that is in memory, or on storage behind a network.
--
-- It belongs to the database, so the API, psql, the tests and the benchmarks all get the same plans.
-- It counts for NEW connections only. Undo: ALTER DATABASE … RESET random_page_cost.
-- ALTER DATABASE wants a literal name, and it differs per environment: hence the DO block.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET random_page_cost = 1.1', current_database());
END
$$;
