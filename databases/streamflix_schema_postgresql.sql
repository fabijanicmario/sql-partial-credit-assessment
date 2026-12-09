-- Streamflix (PostgreSQL): 25 tables (pgAdmin 4 export). Schema only, no data.
-- Version used by most FER exams (DA database streamflix_v2: 7,633 submissions of the main dataset);
-- see streamflix_schema_exam_version_postgresql.sql for the earlier version.

BEGIN;


CREATE TABLE IF NOT EXISTS public.actor
(
    actorid integer NOT NULL,
    firstname character varying(50) COLLATE pg_catalog."default" NOT NULL,
    lastname character varying(50) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT actor_pkey PRIMARY KEY (actorid)
);

CREATE TABLE IF NOT EXISTS public.actortrack
(
    actorid integer NOT NULL,
    trackid integer NOT NULL,
    charactername character varying(500) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT actortrack_pkey PRIMARY KEY (actorid, trackid)
);

CREATE TABLE IF NOT EXISTS public.audiolang
(
    trackid integer NOT NULL,
    audiolangid integer NOT NULL,
    isnative smallint,
    CONSTRAINT audiolang_pkey PRIMARY KEY (trackid, audiolangid)
);

CREATE TABLE IF NOT EXISTS public.brand
(
    brandid integer NOT NULL,
    brandname character varying(255) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT brand_pkey PRIMARY KEY (brandid)
);

CREATE TABLE IF NOT EXISTS public.browser
(
    browserid integer NOT NULL,
    browsername character varying(40) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT browser_pkey PRIMARY KEY (browserid)
);

CREATE TABLE IF NOT EXISTS public.device
(
    deviceid character varying(32) COLLATE pg_catalog."default" NOT NULL,
    brandid integer,
    devicetypeid integer,
    CONSTRAINT deviceid_pkey PRIMARY KEY (deviceid)
);

CREATE TABLE IF NOT EXISTS public.devicetype
(
    devicetypeid integer NOT NULL,
    devicetypename character varying(255) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT devicetype_pkey PRIMARY KEY (devicetypeid)
);

CREATE TABLE IF NOT EXISTS public.genre
(
    genreid integer NOT NULL,
    genrename character varying(20) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT genre_pkey PRIMARY KEY (genreid)
);

CREATE TABLE IF NOT EXISTS public.language
(
    langid integer NOT NULL,
    langname character varying(20) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT language_pkey PRIMARY KEY (langid)
);

CREATE TABLE IF NOT EXISTS public.movie
(
    trackid integer NOT NULL,
    boxincome integer,
    prevmovieid integer,
    CONSTRAINT movie_pkey PRIMARY KEY (trackid)
);

CREATE TABLE IF NOT EXISTS public.oscarcategory
(
    oscarcategoryid serial NOT NULL,
    oscarcategoryname character varying(255) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT oscarcategory_pkey PRIMARY KEY (oscarcategoryid)
);

CREATE TABLE IF NOT EXISTS public.oscarnominee
(
    oscarnomineeid serial NOT NULL,
    oscarcategoryid integer NOT NULL,
    trackid integer NOT NULL,
    iswinner boolean NOT NULL,
    oscaryear integer NOT NULL,
    CONSTRAINT oscarnominee_pkey PRIMARY KEY (oscarnomineeid)
);

CREATE TABLE IF NOT EXISTS public.owner
(
    ownerid integer NOT NULL,
    oemail character varying(50) COLLATE pg_catalog."default" NOT NULL,
    firstname character varying(20) COLLATE pg_catalog."default" NOT NULL,
    lastname character varying(20) COLLATE pg_catalog."default" NOT NULL,
    dateofbirth date NOT NULL,
    gender character varying(1) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT owner_pkey PRIMARY KEY (ownerid)
);

CREATE TABLE IF NOT EXISTS public.ownerpack
(
    packid integer NOT NULL,
    ownerid integer NOT NULL,
    packstartdate date NOT NULL,
    packenddate date,
    freemonths smallint,
    CONSTRAINT ownerpack_pkey PRIMARY KEY (packid, ownerid, packstartdate)
);

CREATE TABLE IF NOT EXISTS public.pack
(
    packid integer NOT NULL,
    packname character varying(20) COLLATE pg_catalog."default" NOT NULL,
    CONSTRAINT pack_pkey PRIMARY KEY (packid)
);

CREATE TABLE IF NOT EXISTS public.packparam
(
    packid integer NOT NULL,
    packparamdatefrom date NOT NULL,
    packparamdateto date,
    pricepermonth numeric(5, 3) NOT NULL,
    streamno numeric(4, 2) NOT NULL,
    CONSTRAINT packparam_pkey PRIMARY KEY (packparamdatefrom, packid)
);

CREATE TABLE IF NOT EXISTS public.payment
(
    ownerid integer NOT NULL,
    paymentdatetime timestamp(0) without time zone NOT NULL,
    packid integer NOT NULL,
    packstartdate date NOT NULL,
    paidamount numeric(5, 2) NOT NULL,
    CONSTRAINT payment_pkey PRIMARY KEY (paymentdatetime, ownerid)
);

CREATE TABLE IF NOT EXISTS public.profile
(
    ownerid integer NOT NULL,
    profilename character varying(35) COLLATE pg_catalog."default" NOT NULL,
    pemail character varying(50) COLLATE pg_catalog."default",
    pagerestriction integer,
    CONSTRAINT profile_pkey PRIMARY KEY (ownerid, profilename)
);

CREATE TABLE IF NOT EXISTS public.profiletrack
(
    ownerid integer NOT NULL,
    profilename character varying(35) COLLATE pg_catalog."default" NOT NULL,
    trackid integer NOT NULL,
    liked smallint,
    CONSTRAINT profiletrack_pkey PRIMARY KEY (ownerid, profilename, trackid)
);

CREATE TABLE IF NOT EXISTS public.show
(
    showid integer NOT NULL,
    showtitle character varying(100) COLLATE pg_catalog."default" NOT NULL,
    showrating numeric(5, 2),
    CONSTRAINT show_pkey PRIMARY KEY (showid)
);

CREATE TABLE IF NOT EXISTS public.showep
(
    trackid integer NOT NULL,
    showid integer NOT NULL,
    seasonno integer NOT NULL,
    episodeno integer NOT NULL,
    CONSTRAINT showep_pkey PRIMARY KEY (trackid),
    CONSTRAINT showep_showid_seasonno_episodeno_key UNIQUE (showid, seasonno, episodeno)
);

CREATE TABLE IF NOT EXISTS public.subtitle
(
    trackid integer NOT NULL,
    subtitlelangid integer NOT NULL,
    CONSTRAINT subtitle_pkey PRIMARY KEY (trackid, subtitlelangid)
);

CREATE TABLE IF NOT EXISTS public.track
(
    trackid integer NOT NULL,
    tracktitle character varying(150) COLLATE pg_catalog."default" NOT NULL,
    releasedate date NOT NULL,
    duration interval NOT NULL,
    tagerestriction integer,
    trackrating numeric(5, 2),
    tracktype character varying(1) COLLATE pg_catalog."default",
    CONSTRAINT track_pkey PRIMARY KEY (trackid)
);

CREATE TABLE IF NOT EXISTS public.trackgenre
(
    trackid integer NOT NULL,
    genreid integer NOT NULL,
    CONSTRAINT trackgenre_pkey PRIMARY KEY (trackid, genreid)
);

CREATE TABLE IF NOT EXISTS public.trackview
(
    deviceid character varying(32) COLLATE pg_catalog."default" NOT NULL,
    browserid integer,
    viewstartdatetime timestamp(0) without time zone NOT NULL,
    trackid integer,
    ownerid integer,
    profilename character varying(35) COLLATE pg_catalog."default",
    savedprogress interval,
    viewenddatetime timestamp(0) without time zone,
    CONSTRAINT trackview_pkey PRIMARY KEY (deviceid, viewstartdatetime)
);

ALTER TABLE IF EXISTS public.actortrack
    ADD CONSTRAINT actortrack_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_actortrack_trackid
    ON public.actortrack(trackid);


ALTER TABLE IF EXISTS public.actortrack
    ADD CONSTRAINT oscar_trackid_fkey FOREIGN KEY (actorid)
    REFERENCES public.actor (actorid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.audiolang
    ADD CONSTRAINT audiolang_audiolangid_fkey FOREIGN KEY (audiolangid)
    REFERENCES public.language (langid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.audiolang
    ADD CONSTRAINT audiolang_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.device
    ADD CONSTRAINT device_brandid_fkey FOREIGN KEY (brandid)
    REFERENCES public.brand (brandid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_device_brandid
    ON public.device(brandid);


ALTER TABLE IF EXISTS public.device
    ADD CONSTRAINT device_devicetypeid_fkey FOREIGN KEY (devicetypeid)
    REFERENCES public.devicetype (devicetypeid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_device_devicetypeid
    ON public.device(devicetypeid);


ALTER TABLE IF EXISTS public.movie
    ADD CONSTRAINT movie_prevmovieid_fkey FOREIGN KEY (prevmovieid)
    REFERENCES public.movie (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.movie
    ADD CONSTRAINT movie_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS movie_pkey
    ON public.movie(trackid);


ALTER TABLE IF EXISTS public.oscarnominee
    ADD CONSTRAINT oscar_categoryid_fkey FOREIGN KEY (oscarcategoryid)
    REFERENCES public.oscarcategory (oscarcategoryid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_oscarnominee_categoryid
    ON public.oscarnominee(oscarcategoryid);


ALTER TABLE IF EXISTS public.oscarnominee
    ADD CONSTRAINT oscar_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.movie (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_oscarnominee_trackid
    ON public.oscarnominee(trackid);


ALTER TABLE IF EXISTS public.ownerpack
    ADD CONSTRAINT ownerpack_ownerid_fkey FOREIGN KEY (ownerid)
    REFERENCES public.owner (ownerid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.ownerpack
    ADD CONSTRAINT ownerpack_packid_fkey FOREIGN KEY (packid)
    REFERENCES public.pack (packid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.packparam
    ADD CONSTRAINT packparam_packid_fkey FOREIGN KEY (packid)
    REFERENCES public.pack (packid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.payment
    ADD CONSTRAINT payment_ownerid_fkey FOREIGN KEY (ownerid)
    REFERENCES public.owner (ownerid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.payment
    ADD CONSTRAINT payment_packid_ownerid_packstartdate_fkey FOREIGN KEY (packid, ownerid, packstartdate)
    REFERENCES public.ownerpack (packid, ownerid, packstartdate) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.profile
    ADD CONSTRAINT profile_ownerid_fkey FOREIGN KEY (ownerid)
    REFERENCES public.owner (ownerid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.profiletrack
    ADD CONSTRAINT profiletrack_ownerid_profilename_fkey FOREIGN KEY (ownerid, profilename)
    REFERENCES public.profile (ownerid, profilename) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.profiletrack
    ADD CONSTRAINT profiletrack_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.showep
    ADD CONSTRAINT showep_showid_fkey FOREIGN KEY (showid)
    REFERENCES public.show (showid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.showep
    ADD CONSTRAINT showep_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS showep_pkey
    ON public.showep(trackid);


ALTER TABLE IF EXISTS public.subtitle
    ADD CONSTRAINT subtitle_subtitlelangid_fkey FOREIGN KEY (subtitlelangid)
    REFERENCES public.language (langid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.subtitle
    ADD CONSTRAINT subtitle_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.trackgenre
    ADD CONSTRAINT trackgenre_genreid_fkey FOREIGN KEY (genreid)
    REFERENCES public.genre (genreid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.trackgenre
    ADD CONSTRAINT trackgenre_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;


ALTER TABLE IF EXISTS public.trackview
    ADD CONSTRAINT trackview_browserid_fkey FOREIGN KEY (browserid)
    REFERENCES public.browser (browserid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_trackview_browserid
    ON public.trackview(browserid);


ALTER TABLE IF EXISTS public.trackview
    ADD CONSTRAINT trackview_deviceid_fkey FOREIGN KEY (deviceid)
    REFERENCES public.device (deviceid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_trackview_deviceid
    ON public.trackview(deviceid);


ALTER TABLE IF EXISTS public.trackview
    ADD CONSTRAINT trackview_ownerid_profilename_fkey FOREIGN KEY (ownerid, profilename)
    REFERENCES public.profile (ownerid, profilename) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_trackview_ownerid_profilename
    ON public.trackview(ownerid, profilename);


ALTER TABLE IF EXISTS public.trackview
    ADD CONSTRAINT trackview_ownerid_profilename_trackid_fkey FOREIGN KEY (ownerid, profilename, trackid)
    REFERENCES public.profiletrack (ownerid, profilename, trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_trackview_ownerid_profilename_trackid
    ON public.trackview(ownerid, profilename, trackid);


ALTER TABLE IF EXISTS public.trackview
    ADD CONSTRAINT trackview_trackid_fkey FOREIGN KEY (trackid)
    REFERENCES public.track (trackid) MATCH SIMPLE
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
CREATE INDEX IF NOT EXISTS idx_trackview_trackid
    ON public.trackview(trackid);

END;