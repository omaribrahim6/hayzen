import postgres from "postgres";
export const sql = postgres({
  host: "/var/run/postgresql",
  user: "collector",
  database: "insights",
  max: 4,
  idle_timeout: 20,
  connect_timeout: 4,
  onnotice: () => {},
});

export async function initialize() {
  await sql`create table if not exists active (
    day date default current_date, id uuid, platform text, version text, companion boolean,
    primary key (day,id))`;
  await sql`create table if not exists campus (
    month date default date_trunc('month',current_date), school text, id uuid,
    primary key (month,school,id))`;
  await sql`create table if not exists engagement (
    month date default date_trunc('month',current_date), school text, id uuid, event text,
    primary key(month, school, id, event))`;
  await sql`create table if not exists cohorts (
    id uuid primary key, started date not null, days smallint[] not null, stages text[] not null)`;
  await sql`create table if not exists receipts (id uuid primary key, day date default current_date)`;
  await sql`create table if not exists totals (
    day date default current_date, kind text, dimensions jsonb, metric text, n bigint not null,
    primary key (day,kind,dimensions,metric))`;
  await sql`create table if not exists directory (month date, school text, installs int, primary key(month,school))`;
}

export async function retain() {
  await sql.begin(async (tx) => {
    await tx`insert into directory select month,school,count(*) from campus
      where month < date_trunc('month',current_date) group by month,school
      on conflict(month,school) do update set installs=excluded.installs`;
    await tx`delete from campus where month < date_trunc('month',current_date)`;
    await tx`delete from engagement where month < date_trunc('month',current_date)`;
    await tx`delete from cohorts where started < current_date - 60`;
    await tx`delete from receipts where day < current_date - 2`;
    await tx`delete from active where day < current_date - 34`;
    await tx`delete from totals where day < current_date - 364`;
    await tx`delete from directory where month < date_trunc('month',current_date) - interval '12 months'`;
  });
}

export async function save(r, db = sql) {
  if (r.kind === "active") {
    await db`insert into active(id,platform,version,companion) values(${r.id},${r.platform},${r.version},${r.companion})
      on conflict (day,id) do update set companion=active.companion or excluded.companion`;
    return;
  }
  if (r.kind === "campus") {
    await db`insert into campus(school,id) values(${r.school},${r.id}) on conflict do nothing`;
    return;
  }
  if (r.kind === "reach" || r.kind === "impact") {
    await db`insert into engagement(school,id,event)
      select ${r.school ?? ""},${r.id},event from unnest(${db.array(r.events)}::text[]) event
      order by event on conflict do nothing`;
    return;
  }
  if (r.kind === "cohort") {
    await db`insert into cohorts(id,started,days,stages)
      values(${r.id},current_date-${r.age}::int,array[${r.age}::smallint],${db.array(r.stages)}::text[])
      on conflict(id) do update set
        days=array(select distinct unnest(cohorts.days || excluded.days)),
        stages=array(select distinct unnest(cohorts.stages || excluded.stages))
      where abs(cohorts.started-excluded.started)<=1`;
    return;
  }
  const { kind, id, ...values } = r;
  const dimensions = {},
    metrics = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "number") metrics[key] = value;
    else dimensions[key] = value;
  }
  if (kind === "runtime" && r.startupMs !== undefined) metrics.samples = 1;
  await db`with fresh as (insert into receipts(id) values(${id}) on conflict do nothing returning id)
    insert into totals(kind,dimensions,metric,n)
    select ${kind}, ${db.json(dimensions)}, key, value::bigint from fresh, jsonb_each_text(${db.json(metrics)}::jsonb)
    order by key on conflict(day,kind,dimensions,metric) do update set n=totals.n+excluded.n`;
}

export async function universities(db = sql) {
  return db`select school, (installs/10)*10 as installs, to_char(month,'YYYY-MM') as month from directory
    where month = date_trunc('month',current_date) - interval '1 month' and installs >= 20 order by installs desc`;
}
