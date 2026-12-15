CREATE TABLE clocks_short_links (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id) IN (12, 32)),
  name TEXT NOT NULL CHECK(length(name) <= 60),
  target INTEGER NOT NULL CHECK(target BETWEEN -8640000000000000 AND 8640000000000000),
  modes TEXT NOT NULL CHECK(json_valid(modes)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO clocks_short_links SELECT id, name, target, modes, created_at FROM clocks;
DROP TABLE clocks;
ALTER TABLE clocks_short_links RENAME TO clocks;
