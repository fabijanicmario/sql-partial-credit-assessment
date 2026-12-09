-- Streamflix (PostgreSQL), earlier version: 23 tables (Pack.PricePerMonth, Pack.StreamNo,
-- OwnerPack.PackStartDateTime/PackEndDateTime; no PackParam, no Payment). Schema only, no data.
-- Used in earlier FER exams; DA fell back to it (database streamflix.streamflixdo2024) for 1,219
-- submissions of the main dataset. This is also the Streamflix DDL given to the LLMs in all prompts.

CREATE TABLE Actor (
    ActorID INTEGER PRIMARY KEY,
    FirstName VARCHAR NOT NULL,
    LastName VARCHAR NOT NULL
);

CREATE TABLE Track (
    TrackID INTEGER PRIMARY KEY,
    TrackTitle VARCHAR NOT NULL,
    ReleaseDate DATE NOT NULL,
    Duration INTERVAL NOT NULL,
    AgeRestriction INTEGER,
    TrackRating NUMERIC,
    TrackType VARCHAR
);

CREATE TABLE ActorTrack (
    ActorID INTEGER NOT NULL REFERENCES Actor(ActorID),
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    CharacterName VARCHAR NOT NULL,
    PRIMARY KEY (ActorID, TrackID)
);

CREATE TABLE AudioLang (
    AudioLangID INTEGER PRIMARY KEY,
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    IsNative SMALLINT
);

CREATE TABLE Brand (
    BrandID INTEGER PRIMARY KEY,
    BrandName VARCHAR NOT NULL
);

CREATE TABLE Browser (
    BrowserID INTEGER PRIMARY KEY,
    BrowserName VARCHAR NOT NULL
);

CREATE TABLE DeviceType (
    DeviceTypeID INTEGER PRIMARY KEY,
    DeviceTypeName VARCHAR NOT NULL
);

CREATE TABLE Device (
    DeviceID VARCHAR PRIMARY KEY,
    BrandID INTEGER REFERENCES Brand(BrandID),
    DeviceTypeID INTEGER REFERENCES DeviceType(DeviceTypeID)
);

CREATE TABLE Genre (
    GenreID INTEGER PRIMARY KEY,
    GenreName VARCHAR NOT NULL
);

CREATE TABLE Language (
    LangID INTEGER PRIMARY KEY,
    LangName VARCHAR NOT NULL
);

CREATE TABLE Movie (
    TrackID INTEGER PRIMARY KEY REFERENCES Track(TrackID),
    BoxIncome INTEGER,
    PrevMovieID INTEGER REFERENCES Movie(TrackID)
);

CREATE TABLE Show (
    ShowID INTEGER PRIMARY KEY,
    ShowTitle VARCHAR NOT NULL,
    ShowRating NUMERIC
);

CREATE TABLE ShowEp (
    TrackID INTEGER PRIMARY KEY REFERENCES Track(TrackID),
    ShowID INTEGER NOT NULL REFERENCES Show(ShowID),
    SeasonNo INTEGER NOT NULL,
    EpisodeNo INTEGER NOT NULL
);

CREATE TABLE Subtitle (
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    SubtitleLangID INTEGER NOT NULL REFERENCES Language(LangID),
    PRIMARY KEY (TrackID, SubtitleLangID)
);

CREATE TABLE OscarCategory (
    OscarCategoryID INTEGER PRIMARY KEY,
    OscarCategoryName VARCHAR NOT NULL
);

CREATE TABLE OscarNominee (
    OscarNomineeID INTEGER PRIMARY KEY,
    OscarCategoryID INTEGER NOT NULL REFERENCES OscarCategory(OscarCategoryID),
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    IsWinner BOOLEAN NOT NULL,
    OscarYear INTEGER NOT NULL
);

CREATE TABLE Owner (
    OwnerID INTEGER PRIMARY KEY,
    OEmail VARCHAR NOT NULL,
    FirstName VARCHAR NOT NULL,
    LastName VARCHAR NOT NULL,
    DateOfBirth DATE NOT NULL,
    Gender VARCHAR NOT NULL
);

CREATE TABLE Pack (
    PackID INTEGER PRIMARY KEY,
    PackName VARCHAR NOT NULL,
    PricePerMonth INTEGER NOT NULL,
    StreamNo NUMERIC NOT NULL
);

CREATE TABLE OwnerPack (
    PackID INTEGER NOT NULL REFERENCES Pack(PackID),
    OwnerID INTEGER NOT NULL REFERENCES Owner(OwnerID),
    PackStartDateTime TIMESTAMP NOT NULL,
    PackEndDateTime TIMESTAMP,
    PRIMARY KEY (PackID, OwnerID)
);

CREATE TABLE Profile (
    OwnerID INTEGER NOT NULL REFERENCES Owner(OwnerID),
    ProfileName VARCHAR NOT NULL,
    PEmail VARCHAR,
    PAgeRestriction INTEGER,
    PRIMARY KEY (OwnerID, ProfileName)
);

CREATE TABLE ProfileTrack (
    OwnerID INTEGER NOT NULL,
    ProfileName VARCHAR NOT NULL,
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    Liked SMALLINT,
    PRIMARY KEY (OwnerID, ProfileName, TrackID),
    FOREIGN KEY (OwnerID, ProfileName) REFERENCES Profile(OwnerID, ProfileName)
);

CREATE TABLE TrackGenre (
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    GenreID INTEGER NOT NULL REFERENCES Genre(GenreID),
    PRIMARY KEY (TrackID, GenreID)
);

CREATE TABLE TrackView (
    DeviceID VARCHAR NOT NULL REFERENCES Device(DeviceID),
    BrowserID INTEGER REFERENCES Browser(BrowserID),
    ViewStartDateTime TIMESTAMP NOT NULL,
    TrackID INTEGER REFERENCES Track(TrackID),
    OwnerID INTEGER REFERENCES Owner(OwnerID),
    ProfileName VARCHAR,
    SavedProgress INTERVAL,
    ViewEndDateTime TIMESTAMP,
    PRIMARY KEY (DeviceID, ViewStartDateTime)
);
