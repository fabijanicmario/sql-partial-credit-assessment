-- AdventureWorksOBP (Microsoft SQL Server) - schema used for the ABU assignments.
-- Schema only (DDL), as given to the LLM in the grading prompt; no data.

CREATE TABLE Drzava (
    IDDrzava INT PRIMARY KEY,
    Naziv NVARCHAR(50)
);

CREATE TABLE Grad (
    IDGrad INT PRIMARY KEY,
    Naziv NVARCHAR(50),
    DrzavaID INT FOREIGN KEY REFERENCES Drzava(IDDrzava)
);

CREATE TABLE Kupac (
    IDKupac INT PRIMARY KEY,
    Ime NVARCHAR(50),
    Prezime NVARCHAR(50),
    Email NVARCHAR(50),
    Telefon NVARCHAR(25),
    GradID INT FOREIGN KEY REFERENCES Grad(IDGrad)
);

CREATE TABLE Komercijalist (
    IDKomercijalist INT PRIMARY KEY,
    Ime NVARCHAR(50),
    Prezime NVARCHAR(50),
    StalniZaposlenik BIT
);

CREATE TABLE KreditnaKartica (
    IDKreditnaKartica INT PRIMARY KEY,
    Tip NVARCHAR(50),
    Broj NVARCHAR(25),
    IstekMjesec TINYINT,
    IstekGodina SMALLINT
);

CREATE TABLE Kategorija (
    IDKategorija INT PRIMARY KEY,
    Naziv NVARCHAR(50)
);

CREATE TABLE Potkategorija (
    IDPotkategorija INT PRIMARY KEY,
    Naziv NVARCHAR(50),
    KategorijaID INT FOREIGN KEY REFERENCES Kategorija(IDKategorija)
);

CREATE TABLE Proizvod (
    IDProizvod INT PRIMARY KEY,
    Naziv NVARCHAR(50),
    BrojProizvoda NVARCHAR(25),
    Boja NVARCHAR(15),
    MinimalnaKolicinaNaSkladistu SMALLINT,
    CijenaBezPDV MONEY,
    PotkategorijaID INT FOREIGN KEY REFERENCES Potkategorija(IDPotkategorija)
);

CREATE TABLE Racun (
    IDRacun INT PRIMARY KEY,
    DatumIzdavanja DATETIME,
    BrojRacuna NVARCHAR(25),
    KupacID INT FOREIGN KEY REFERENCES Kupac(IDKupac),
    KomercijalistID INT FOREIGN KEY REFERENCES Komercijalist(IDKomercijalist),
    KreditnaKarticaID INT FOREIGN KEY REFERENCES KreditnaKartica(IDKreditnaKartica),
    Komentar NVARCHAR(128)
);

CREATE TABLE Stavka (
    IDStavka INT PRIMARY KEY,
    RacunID INT FOREIGN KEY REFERENCES Racun(IDRacun),
    ProizvodID INT FOREIGN KEY REFERENCES Proizvod(IDProizvod),
    Kolicina SMALLINT,
    CijenaPoKomadu MONEY,
    PopustUPostocima MONEY,
    UkupnaCijena NUMERIC(38,6)
);
