export async function stats(db) {
  const [activity] = await db`select count(distinct id) filter(where day=current_date) as today,
    count(distinct id) filter(where day>=greatest(current_date-6,date_trunc('month',current_date))) as week,
    count(distinct id) as month, count(distinct id) filter(where companion) as companion from active
    where day>=date_trunc('month',current_date)`;
  const [repeat] =
    await db`select count(*) as returning from (select id from active where day>=date_trunc('month',current_date)
    group by id having count(*)>1) t`;
  const schools =
    await db`select school, coalesce(c.installs, 0) as installs, coalesce(d.installs, 0) as previous
    from (select school,count(*) as installs from campus where month=date_trunc('month',current_date) group by school) c
    full join (select school,installs from directory where month=date_trunc('month',current_date)-interval '1 month') d
    using(school) order by installs desc, school`;
  const releases =
    await db`select platform,version,count(*) as installs from active where day=current_date group by platform,version`;
  const metrics = await db`select kind,dimensions,jsonb_object_agg(metric,n) as values,
    jsonb_object_agg(metric,coalesce(recent,0)) as week,
    jsonb_object_agg(metric,to_char(last_issue,'YYYY-MM-DD')) as last_issue from
    (select kind,dimensions,metric,sum(n) as n, sum(n) filter(where day>=current_date-6) as recent,
      max(day) filter(where n>0) as last_issue
      from totals where day>=current_date-29 group by kind,dimensions,metric) t
    group by kind,dimensions order by kind,dimensions`;
  const trend =
    await db`select to_char(day,'YYYY-MM-DD') as day,count(*) as active from active group by day order by day desc`;
  const [installed] = await db`select to_regclass('engagement') is not null as ready`;
  const engagement = installed.ready
    ? await db`
    with flags as (select school,id,array_agg(event) as events from engagement
      where month=date_trunc('month',current_date) group by school,id)
    select school,event,count(*)::int as installs,
      count(*) filter(where not ('synced'=any(events)))::int as unsynced
    from flags cross join lateral unnest(events) event group by school,event order by installs desc`
    : [];
  const [cohort] = installed.ready
    ? await db`
    select count(*) filter(where started>=current_date-29)::int as started,
      count(*) filter(where started>=current_date-29 and 'selected'=any(stages))::int as selected,
      count(*) filter(where started>=current_date-29 and 'signed'=any(stages))::int as signed,
      count(*) filter(where started>=current_date-29 and 'synced'=any(stages))::int as synced,
      count(*) filter(where started>=current_date-29 and 'answered'=any(stages))::int as answered
    from cohorts where 0=any(days)`
    : [];
  const retention = installed.ready
    ? await db`
    select age,count(id)::int as eligible,count(id) filter(where age=any(days))::int as returned
    from (values (1),(7),(30)) as d(age) left join cohorts
      on 0=any(days) and started+age between current_date-30 and current_date-1
    group by age order by age`
    : [];
  return {
    activity: { ...activity, ...repeat },
    schools,
    releases,
    metrics,
    trend,
    engagement,
    cohort,
    retention,
  };
}
