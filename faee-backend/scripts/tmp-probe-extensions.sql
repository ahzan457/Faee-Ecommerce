SELECT e.extname AS extension, n.nspname AS installed_in
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
 WHERE e.extname IN ('pgcrypto','citext');
