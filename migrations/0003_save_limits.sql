ALTER TABLE clocks ADD COLUMN fingerprint TEXT;
CREATE UNIQUE INDEX clocks_fingerprint ON clocks(fingerprint);

CREATE TABLE clock_save_limits (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  total_count INTEGER NOT NULL,
  day TEXT NOT NULL,
  daily_count INTEGER NOT NULL
);
INSERT INTO clock_save_limits (id, total_count, day, daily_count)
SELECT 1, COUNT(*), date('now'), COUNT(CASE WHEN date(created_at) = date('now') THEN 1 END) FROM clocks;

CREATE TRIGGER clocks_limit_before_insert BEFORE INSERT ON clocks
WHEN (SELECT total_count >= 100000 OR (day = date('now') AND daily_count >= 1000) FROM clock_save_limits WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'clock_quota_exceeded');
END;

CREATE TRIGGER clocks_count_after_insert AFTER INSERT ON clocks
BEGIN
  UPDATE clock_save_limits
  SET total_count = total_count + 1,
      daily_count = CASE WHEN day = date('now') THEN daily_count + 1 ELSE 1 END,
      day = date('now')
  WHERE id = 1;
END;

CREATE TRIGGER clocks_count_after_delete AFTER DELETE ON clocks
BEGIN
  UPDATE clock_save_limits SET total_count = total_count - 1 WHERE id = 1;
END;
