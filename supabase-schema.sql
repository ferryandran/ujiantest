-- RuangUji Supabase schema. Run once in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.ruanguji_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.ruanguji_exams (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null unique default true check (singleton),
  name text not null,
  subject text not null,
  class_name text not null,
  exam_date date not null,
  duration_seconds integer not null default 600 check (duration_seconds > 0),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.ruanguji_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.ruanguji_exams(id) on delete cascade,
  position integer not null check (position > 0),
  question_text text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_index integer not null check (correct_index between 0 and 3),
  unique (exam_id, position)
);
create table if not exists public.ruanguji_submissions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.ruanguji_exams(id),
  student_name text not null,
  attendance_number text not null,
  correct_count integer not null,
  total_questions integer not null,
  score numeric(5,2) not null,
  submitted_at timestamptz not null default now()
);
create table if not exists public.ruanguji_submission_answers (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.ruanguji_submissions(id) on delete cascade,
  position integer not null,
  question_text text not null,
  options jsonb not null,
  selected_index integer check (selected_index between 0 and 3),
  correct_index integer not null check (correct_index between 0 and 3),
  is_correct boolean not null,
  unique (submission_id, position)
);
create index if not exists ruanguji_submissions_submitted_at_idx on public.ruanguji_submissions (submitted_at desc);
create index if not exists ruanguji_submission_answers_submission_idx on public.ruanguji_submission_answers (submission_id, position);

create or replace function public.ruanguji_is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.ruanguji_admins where user_id = auth.uid()); $$;

alter table public.ruanguji_admins enable row level security;
alter table public.ruanguji_exams enable row level security;
alter table public.ruanguji_questions enable row level security;
alter table public.ruanguji_submissions enable row level security;
alter table public.ruanguji_submission_answers enable row level security;

drop policy if exists "admin can read own admin marker" on public.ruanguji_admins;
create policy "admin can read own admin marker" on public.ruanguji_admins for select to authenticated using (user_id = auth.uid());
drop policy if exists "admins manage exams" on public.ruanguji_exams;
create policy "admins manage exams" on public.ruanguji_exams for all to authenticated using (public.ruanguji_is_admin()) with check (public.ruanguji_is_admin());
drop policy if exists "admins manage questions" on public.ruanguji_questions;
create policy "admins manage questions" on public.ruanguji_questions for all to authenticated using (public.ruanguji_is_admin()) with check (public.ruanguji_is_admin());
drop policy if exists "admins read submissions" on public.ruanguji_submissions;
create policy "admins read submissions" on public.ruanguji_submissions for select to authenticated using (public.ruanguji_is_admin());
drop policy if exists "admins read answer details" on public.ruanguji_submission_answers;
create policy "admins read answer details" on public.ruanguji_submission_answers for select to authenticated using (public.ruanguji_is_admin());

grant select, insert, update, delete on public.ruanguji_exams, public.ruanguji_questions to authenticated;
grant select on public.ruanguji_submissions, public.ruanguji_submission_answers to authenticated;
grant select on public.ruanguji_admins to authenticated;
grant execute on function public.ruanguji_is_admin() to authenticated;

create or replace function public.ruanguji_get_active_exam()
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'subject', e.subject, 'className', e.class_name,
    'date', e.exam_date, 'durationSeconds', e.duration_seconds,
    'questions', coalesce((select jsonb_agg(jsonb_build_object(
      'id', q.id, 'position', q.position, 't', q.question_text, 'o', q.options
    ) order by q.position) from public.ruanguji_questions q where q.exam_id = e.id), '[]'::jsonb)
  )
  from public.ruanguji_exams e where e.singleton = true and e.is_active = true limit 1;
$$;

create or replace function public.ruanguji_save_exam(p_exam jsonb, p_questions jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_exam_id uuid;
begin
  if not public.ruanguji_is_admin() then raise exception 'Admin access required'; end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) < 1 then raise exception 'At least one question is required'; end if;
  insert into public.ruanguji_exams(singleton,name,subject,class_name,exam_date,duration_seconds,is_active,updated_at)
  values(true,p_exam->>'name',p_exam->>'subject',p_exam->>'className',(p_exam->>'date')::date,coalesce((p_exam->>'durationSeconds')::integer,600),true,now())
  on conflict(singleton) do update set name=excluded.name,subject=excluded.subject,class_name=excluded.class_name,exam_date=excluded.exam_date,duration_seconds=excluded.duration_seconds,is_active=true,updated_at=now()
  returning id into v_exam_id;
  delete from public.ruanguji_questions where exam_id=v_exam_id;
  insert into public.ruanguji_questions(exam_id,position,question_text,options,correct_index)
  select v_exam_id, (item->>'position')::integer, item->>'t', item->'o', (item->>'a')::integer
  from jsonb_array_elements(p_questions) as items(item);
  return public.ruanguji_get_active_exam();
end;
$$;

create or replace function public.ruanguji_submit_exam(p_exam_id uuid, p_student_name text, p_attendance_number text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_submission_id uuid; v_correct integer; v_total integer; v_score numeric(5,2);
begin
  if length(trim(p_student_name)) = 0 or length(trim(p_attendance_number)) = 0 then raise exception 'Student name and attendance number are required'; end if;
  if not exists(select 1 from public.ruanguji_exams where id=p_exam_id and is_active=true) then raise exception 'Exam is not active'; end if;
  select count(*), count(*) filter (where q.correct_index = nullif(a.item->>'selected_index','')::integer)
  into v_total, v_correct
  from public.ruanguji_questions q
  left join lateral (select value as item from jsonb_array_elements(coalesce(p_answers,'[]'::jsonb)) where (value->>'position')::integer=q.position limit 1) a on true
  where q.exam_id=p_exam_id;
  v_score := case when v_total=0 then 0 else round((v_correct::numeric/v_total)*100,2) end;
  insert into public.ruanguji_submissions(exam_id,student_name,attendance_number,correct_count,total_questions,score)
  values(p_exam_id,trim(p_student_name),trim(p_attendance_number),v_correct,v_total,v_score) returning id into v_submission_id;
  insert into public.ruanguji_submission_answers(submission_id,position,question_text,options,selected_index,correct_index,is_correct)
  select v_submission_id,q.position,q.question_text,q.options,
    nullif(a.item->>'selected_index','')::integer,q.correct_index,
    coalesce(q.correct_index = nullif(a.item->>'selected_index','')::integer, false)
  from public.ruanguji_questions q
  left join lateral (select value as item from jsonb_array_elements(coalesce(p_answers,'[]'::jsonb)) where (value->>'position')::integer=q.position limit 1) a on true
  where q.exam_id=p_exam_id order by q.position;
  return jsonb_build_object('submission_id',v_submission_id,'correct_count',v_correct,'total_questions',v_total,'score',v_score);
end;
$$;

revoke all on function public.ruanguji_get_active_exam() from public;
revoke all on function public.ruanguji_save_exam(jsonb,jsonb) from public;
revoke all on function public.ruanguji_submit_exam(uuid,text,text,jsonb) from public;
grant execute on function public.ruanguji_get_active_exam() to anon, authenticated;
grant execute on function public.ruanguji_save_exam(jsonb,jsonb) to authenticated;
grant execute on function public.ruanguji_submit_exam(uuid,text,text,jsonb) to anon, authenticated;


