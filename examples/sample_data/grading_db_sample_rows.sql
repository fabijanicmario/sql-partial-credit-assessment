-- Invented sample rows for the grading database (databases/grading_db_schema_postgresql.sql):
-- one FER-style assignment on Streamflix with three student submissions and one ABU-style
-- assignment on AdventureWorksOBP with two submissions. All texts, solutions and scores are
-- fictitious; they only show how the tables are filled and let the services be tried out.

INSERT INTO tasksource (idtasksource, name, description) VALUES
  (1, 'FER', 'PostgreSQL assignments on Streamflix'),
  (2, 'ABU', 'SQL Server assignments on AdventureWorksOBP');

INSERT INTO taskpool (idtaskpool, taskpoolname) VALUES
  (2, 'INNER JOIN'), (6, 'Simple GROUP BY');

INSERT INTO taskconfig (idtaskconfig, name, description, configjson, taskpoolid) VALUES
  ('SAMPLE_P2', 'Sample INNER JOIN', 'Sample configuration, category 2', NULL, 2),
  ('SAMPLE_P6', 'Sample GROUP BY',  'Sample configuration, category 6', NULL, 6);

INSERT INTO task (idtask, tasksourceid, taskconfigid, examtermdate, examgroup, taskcode, tasktext,
                  maxpoints, correctsolution, engineid) VALUES
  (1, 1, 'SAMPLE_P2', '2026-01-15', 'A', 'Z1',
   'List the titles of all drama tracks released after 2020, ordered by title.', 4,
   'SELECT t.tracktitle FROM track t JOIN trackgenre tg ON tg.trackid = t.trackid JOIN genre g ON g.genreid = tg.genreid WHERE g.genrename = ''Drama'' AND t.releasedate > ''2020-12-31'' ORDER BY t.tracktitle;',
   1),
  (2, 2, 'SAMPLE_P6', '2026-01-20', 'B', 'Z1',
   'For every product category, show its name and the number of products in it.', 3,
   'SELECT k.Naziv, COUNT(*) AS BrojProizvoda FROM Kategorija k JOIN Potkategorija pk ON pk.KategorijaID = k.IDKategorija JOIN Proizvod p ON p.PotkategorijaID = pk.IDPotkategorija GROUP BY k.Naziv;',
   2);

INSERT INTO student (idstudent) VALUES (1), (2), (3);

INSERT INTO tograde (idtograde, taskid, studentid, examtermdate, examgroup, taskcode, studentsolution,
                     teachergradedpoints, teachergradedpercentage, teacherfeedback) VALUES
  -- correct, written differently from the reference
  (1, 1, 1, '2026-01-15', 'A', 'Z1',
   'select tracktitle from track, trackgenre, genre where track.trackid = trackgenre.trackid and trackgenre.genreid = genre.genreid and genrename = ''Drama'' and extract(year from releasedate) >= 2021 order by 1',
   4, 1.00, 'Correct.'),
  -- date condition missing
  (2, 1, 2, '2026-01-15', 'A', 'Z1',
   'SELECT tracktitle FROM track JOIN trackgenre USING (trackid) JOIN genre USING (genreid) WHERE genrename = ''Drama'' ORDER BY tracktitle',
   2, 0.50, 'Release date condition missing.'),
  -- wrong join, genre ignored
  (3, 1, 3, '2026-01-15', 'A', 'Z1',
   'SELECT tracktitle FROM track WHERE releasedate > ''2020-12-31''',
   1, 0.25, 'Genre not considered, no ordering.'),
  -- correct
  (4, 2, 1, '2026-01-20', 'B', 'Z1',
   'SELECT k.Naziv, COUNT(p.IDProizvod) FROM Kategorija k INNER JOIN Potkategorija pk ON k.IDKategorija = pk.KategorijaID INNER JOIN Proizvod p ON pk.IDPotkategorija = p.PotkategorijaID GROUP BY k.Naziv',
   3, 1.00, 'Correct.'),
  -- counts subcategories instead of products
  (5, 2, 2, '2026-01-20', 'B', 'Z1',
   'SELECT k.Naziv, COUNT(*) FROM Kategorija k JOIN Potkategorija pk ON pk.KategorijaID = k.IDKategorija GROUP BY k.Naziv',
   1, 0.33, 'Counts subcategories, not products.');

INSERT INTO gradingmethod (idgradingmethod, methodname) VALUES
  (1, 'Dynamic analysis'), (2, 'Static analysis'), (3, 'ChatGPT'), (4, 'Gemini'),
  (5, 'Claude'), (6, 'deepseek-v4-pro-0813');

-- keep the sequences ahead of the explicit ids above
SELECT setval('student_idstudent_seq', 3);
SELECT setval('gradingmethod_idgradingmethod_seq', 6);
