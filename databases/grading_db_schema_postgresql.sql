-- Grading database (PostgreSQL): schema only, no data.
-- Tables used by the batch runner, the calibration runner and the LLM grading scripts.

CREATE TABLE public.correctsolution (
    idcorrectsolution bigint NOT NULL,
    taskid bigint,
    togradeid bigint,
    correctsolution character varying(400000),
    initialcorrectsolution boolean,
    correctsolutiontimestamp timestamp without time zone DEFAULT now(),
    runid bigint,
    approved boolean
);

CREATE SEQUENCE public.correctsolution_idcorrectsolution_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.correctsolution_idcorrectsolution_seq OWNED BY public.correctsolution.idcorrectsolution;

CREATE TABLE public.ga (
    idga bigint NOT NULL,
    taskconfigid character varying(50),
    generationid bigint,
    ffscore real,
    ffscoretimestamp timestamp without time zone DEFAULT now(),
    gradingduration timestamp without time zone,
    description character varying(1000)
);

CREATE SEQUENCE public.ga_idga_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ga_idga_seq OWNED BY public.ga.idga;

CREATE TABLE public.graded (
    idgraded bigint NOT NULL,
    togradeid bigint,
    gradingmethodid bigint,
    gradedtimestamp timestamp without time zone DEFAULT now(),
    givenpercentage real,
    givenfeedback character varying(10000),
    correctsolutionid bigint,
    givenpoints real,
    maxpoints real
);

CREATE SEQUENCE public.graded_idgraded_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.graded_idgraded_seq OWNED BY public.graded.idgraded;

CREATE TABLE public.gradingmethod (
    idgradingmethod bigint NOT NULL,
    methodname character varying(200)
);

CREATE SEQUENCE public.gradingmethod_idgradingmethod_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.gradingmethod_idgradingmethod_seq OWNED BY public.gradingmethod.idgradingmethod;

CREATE TABLE public.run (
    idrun bigint NOT NULL,
    runstart timestamp without time zone DEFAULT now(),
    runend timestamp without time zone,
    runstatusid bigint,
    taskid bigint
);

CREATE SEQUENCE public.run_idrun_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.run_idrun_seq OWNED BY public.run.idrun;

CREATE TABLE public.runstatus (
    idrunstatus bigint NOT NULL,
    statusname character varying(200)
);

CREATE SEQUENCE public.runstatus_idrunstatus_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.runstatus_idrunstatus_seq OWNED BY public.runstatus.idrunstatus;

CREATE TABLE public.student (
    idstudent bigint NOT NULL
    -- Personal-data columns of the original system are omitted here;
    -- only pseudonymous student IDs are needed for the analyses.
);

CREATE SEQUENCE public.student_idstudent_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.student_idstudent_seq OWNED BY public.student.idstudent;

CREATE TABLE public.task (
    idtask bigint NOT NULL,
    tasksourceid bigint,
    taskconfigid character varying(50) DEFAULT 'SFWGHO'::character varying,
    examtermdate date,
    examgroup character(1000),
    taskcode character(50),
    tasktext character varying(400000),
    maxpoints real,
    correctsolution character varying(400000),
    description character varying(1000),
    checktupleorder boolean DEFAULT false,
    strictcheck boolean DEFAULT false,
    sqlcheck boolean DEFAULT false,
    relalg boolean DEFAULT false,
    permissive boolean DEFAULT false
);

CREATE SEQUENCE public.task_idtask_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.task_idtask_seq OWNED BY public.task.idtask;

CREATE TABLE public.taskconfig (
    idtaskconfig character varying(50) NOT NULL,
    name character varying(100) NOT NULL,
    description character varying(1000),
    configjson json
);

CREATE TABLE public.tasksource (
    idtasksource bigint NOT NULL,
    name character varying(100) NOT NULL,
    description character varying(1000)
);

CREATE SEQUENCE public.tasksource_idtasksource_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.tasksource_idtasksource_seq OWNED BY public.tasksource.idtasksource;

CREATE TABLE public.tograde (
    idtograde bigint NOT NULL,
    taskid bigint DEFAULT 1,
    studentid bigint DEFAULT 1,
    examtermdate date,
    examgroup character(1000),
    taskcode character(50),
    studentsolution character varying(400000),
    teachergradedpoints real,
    teachergradedpercentage real,
    togradenow boolean DEFAULT true,
    teacherfeedback character varying(50000),
    description character varying(1000)
);

CREATE SEQUENCE public.tograde_idtograde_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.tograde_idtograde_seq OWNED BY public.tograde.idtograde;

ALTER TABLE ONLY public.correctsolution ALTER COLUMN idcorrectsolution SET DEFAULT nextval('public.correctsolution_idcorrectsolution_seq'::regclass);

ALTER TABLE ONLY public.ga ALTER COLUMN idga SET DEFAULT nextval('public.ga_idga_seq'::regclass);

ALTER TABLE ONLY public.graded ALTER COLUMN idgraded SET DEFAULT nextval('public.graded_idgraded_seq'::regclass);

ALTER TABLE ONLY public.gradingmethod ALTER COLUMN idgradingmethod SET DEFAULT nextval('public.gradingmethod_idgradingmethod_seq'::regclass);

ALTER TABLE ONLY public.run ALTER COLUMN idrun SET DEFAULT nextval('public.run_idrun_seq'::regclass);

ALTER TABLE ONLY public.runstatus ALTER COLUMN idrunstatus SET DEFAULT nextval('public.runstatus_idrunstatus_seq'::regclass);

ALTER TABLE ONLY public.student ALTER COLUMN idstudent SET DEFAULT nextval('public.student_idstudent_seq'::regclass);

ALTER TABLE ONLY public.task ALTER COLUMN idtask SET DEFAULT nextval('public.task_idtask_seq'::regclass);

ALTER TABLE ONLY public.tasksource ALTER COLUMN idtasksource SET DEFAULT nextval('public.tasksource_idtasksource_seq'::regclass);

ALTER TABLE ONLY public.tograde ALTER COLUMN idtograde SET DEFAULT nextval('public.tograde_idtograde_seq'::regclass);

ALTER TABLE ONLY public.correctsolution
    ADD CONSTRAINT correctsolution_pkey PRIMARY KEY (idcorrectsolution);

ALTER TABLE ONLY public.ga
    ADD CONSTRAINT ga_pkey PRIMARY KEY (idga);

ALTER TABLE ONLY public.graded
    ADD CONSTRAINT graded_pkey PRIMARY KEY (idgraded);

ALTER TABLE ONLY public.gradingmethod
    ADD CONSTRAINT gradingmethod_pkey PRIMARY KEY (idgradingmethod);

ALTER TABLE ONLY public.run
    ADD CONSTRAINT run_pkey PRIMARY KEY (idrun);

ALTER TABLE ONLY public.runstatus
    ADD CONSTRAINT runstatus_pkey PRIMARY KEY (idrunstatus);

ALTER TABLE ONLY public.student
    ADD CONSTRAINT student_pkey PRIMARY KEY (idstudent);

ALTER TABLE ONLY public.task
    ADD CONSTRAINT task_pkey PRIMARY KEY (idtask);

ALTER TABLE ONLY public.taskconfig
    ADD CONSTRAINT taskconfig_pkey PRIMARY KEY (idtaskconfig);

ALTER TABLE ONLY public.tasksource
    ADD CONSTRAINT tasksource_pkey PRIMARY KEY (idtasksource);

ALTER TABLE ONLY public.tograde
    ADD CONSTRAINT tograde_pkey PRIMARY KEY (idtograde);

ALTER TABLE ONLY public.correctsolution
    ADD CONSTRAINT correctsolution_runid_fkey FOREIGN KEY (runid) REFERENCES public.run(idrun);

ALTER TABLE ONLY public.correctsolution
    ADD CONSTRAINT correctsolution_taskid_fkey FOREIGN KEY (taskid) REFERENCES public.task(idtask);

ALTER TABLE ONLY public.correctsolution
    ADD CONSTRAINT correctsolution_togradeid_fkey FOREIGN KEY (togradeid) REFERENCES public.tograde(idtograde);

ALTER TABLE ONLY public.ga
    ADD CONSTRAINT ga_taskconfigid_fkey FOREIGN KEY (taskconfigid) REFERENCES public.taskconfig(idtaskconfig);

ALTER TABLE ONLY public.graded
    ADD CONSTRAINT graded_correctsolutionid_fkey FOREIGN KEY (correctsolutionid) REFERENCES public.correctsolution(idcorrectsolution);

ALTER TABLE ONLY public.graded
    ADD CONSTRAINT graded_gradingmethodid_fkey FOREIGN KEY (gradingmethodid) REFERENCES public.gradingmethod(idgradingmethod);

ALTER TABLE ONLY public.graded
    ADD CONSTRAINT graded_togradeid_fkey FOREIGN KEY (togradeid) REFERENCES public.tograde(idtograde);

ALTER TABLE ONLY public.run
    ADD CONSTRAINT run_runstatusid_fkey FOREIGN KEY (runstatusid) REFERENCES public.runstatus(idrunstatus);

ALTER TABLE ONLY public.run
    ADD CONSTRAINT run_taskid_fkey FOREIGN KEY (taskid) REFERENCES public.task(idtask);

ALTER TABLE ONLY public.task
    ADD CONSTRAINT task_taskconfigid_fkey FOREIGN KEY (taskconfigid) REFERENCES public.taskconfig(idtaskconfig);

ALTER TABLE ONLY public.task
    ADD CONSTRAINT task_tasksourceid_fkey FOREIGN KEY (tasksourceid) REFERENCES public.tasksource(idtasksource);

ALTER TABLE ONLY public.tograde
    ADD CONSTRAINT tograde_studentid_fkey FOREIGN KEY (studentid) REFERENCES public.student(idstudent);

ALTER TABLE ONLY public.tograde
    ADD CONSTRAINT tograde_taskid_fkey FOREIGN KEY (taskid) REFERENCES public.task(idtask);

-- ---------------------------------------------------------------------------
-- Additions used by the later experiments (LLM grading scripts, task pools).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.taskpool (
    idtaskpool bigint PRIMARY KEY,
    taskpoolname character varying(200)      -- assignment category, e.g. "INNER JOIN"
);

ALTER TABLE public.taskconfig ADD COLUMN IF NOT EXISTS taskpoolid bigint;

ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS comment character varying(1000);
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS teachergradedpoints real;
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS teachergradedpercentage real;
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS pool character varying(200);
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS run integer;
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS rawresponse text;
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS confidence real;
ALTER TABLE public.graded ADD COLUMN IF NOT EXISTS confidencereasons text;
ALTER TABLE public.task ADD COLUMN IF NOT EXISTS engineid bigint;   -- 1 = PostgreSQL (FER), 2 = SQL Server (ABU)
