-- Invented sample rows for the Streamflix test database (25-table version,
-- databases/streamflix_schema_postgresql.sql, database streamflix_v2, schema public).
-- Enough to run the sample FER assignment in grading_db_sample_rows.sql through dynamic analysis.
-- All titles, names and values are fictitious.

INSERT INTO genre (genreid, genrename) VALUES
  (1, 'Drama'), (2, 'Comedy'), (3, 'Documentary');

INSERT INTO track (trackid, tracktitle, releasedate, duration, tagerestriction, trackrating, tracktype) VALUES
  (101, 'Northern Lights',     '2019-03-14', '01:52:00', 12, 7.40, 'M'),
  (102, 'The Quiet Harbour',   '2021-06-02', '01:47:00', 12, 8.10, 'M'),
  (103, 'Paper Moons',         '2022-11-20', '01:35:00',  7, 6.20, 'M'),
  (104, 'Salt and Stone',      '2023-02-08', '02:05:00', 16, 7.90, 'M'),
  (105, 'Inside the Hive',     '2021-09-30', '00:58:00',  0, 8.60, 'M'),
  (106, 'Laugh Track Diaries', '2020-01-17', '01:29:00', 12, 5.80, 'M');

INSERT INTO trackgenre (trackid, genreid) VALUES
  (101, 1), (102, 1), (103, 2), (104, 1), (104, 3), (105, 3), (106, 2);

INSERT INTO movie (trackid, boxincome, prevmovieid) VALUES
  (101, 1200000, NULL), (102, 3400000, NULL), (103, 800000, NULL),
  (104, 2100000, 101), (105, NULL, NULL), (106, 450000, NULL);

INSERT INTO actor (actorid, firstname, lastname) VALUES
  (1, 'Ana', 'Example'), (2, 'Ivan', 'Sample'), (3, 'Maja', 'Placeholder');

INSERT INTO actortrack (actorid, trackid, charactername) VALUES
  (1, 101, 'Captain'), (2, 102, 'Lighthouse keeper'), (1, 104, 'Narrator'), (3, 103, 'Neighbour');
