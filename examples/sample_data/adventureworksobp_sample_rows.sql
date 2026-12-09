-- Invented sample rows for the AdventureWorksOBP test database
-- (databases/adventureworksobp_schema_mssql.sql). Enough for the sample ABU assignment in
-- grading_db_sample_rows.sql. Plain INSERT statements (SQL Server and PostgreSQL syntax).

INSERT INTO Kategorija (IDKategorija, Naziv) VALUES (1, 'Bicikli'), (2, 'Oprema');
INSERT INTO Potkategorija (IDPotkategorija, Naziv, KategorijaID) VALUES
  (10, 'Cestovni bicikli', 1), (11, 'Brdski bicikli', 1), (20, 'Kacige', 2);
INSERT INTO Proizvod (IDProizvod, Naziv, BrojProizvoda, Boja, MinimalnaKolicinaNaSkladistu, CijenaBezPDV, PotkategorijaID) VALUES
  (100, 'Sample Road 100', 'SR-100', 'Crvena', 5, 899.00, 10),
  (101, 'Sample Road 200', 'SR-200', 'Crna',   5, 1199.00, 10),
  (110, 'Sample Trail 50', 'ST-050', 'Zelena', 3, 749.00, 11),
  (200, 'Sample Helmet',   'SH-001', 'Bijela', 10, 59.00, 20);
