-- DossierAlberta : le compteur des projets de loi les plus consultés (3 déc. 2026).
-- À exécuter UNE FOIS dans le projet Supabase de DossierQuébec : SQL Editor → coller → Run.
-- Re-exécutable sans erreur. Aucune donnée sur la personne : un total par projet et par jour.
create table if not exists public.ab_vues_projets (
  bill_id bigint not null,
  jour date not null default current_date,
  vues integer not null default 0,
  primary key (bill_id, jour)
);
alter table public.ab_vues_projets enable row level security;
revoke all on public.ab_vues_projets from anon, authenticated;
grant select, insert, update, delete on public.ab_vues_projets to service_role;

-- +1 vue. Seuls les identifiants de projet de l Alberta passent (31e législature : 31xxxxx) (législature × 100 000
-- + session × 1 000 + numéro) et un projet plafonne à 5 000 vues par jour.
create or replace function public.ab_compter_vue(p_bill bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_bill is null or p_bill < 3000000 or p_bill > 3999999
     or (p_bill / 1000) % 100 not between 1 and 9 or p_bill % 1000 = 0 then
    return;
  end if;
  insert into public.ab_vues_projets (bill_id, jour, vues) values (p_bill, current_date, 1)
  on conflict (bill_id, jour) do update set vues = ab_vues_projets.vues + 1
  where ab_vues_projets.vues < 5000;
end;
$$;
revoke execute on function public.ab_compter_vue(bigint) from public;
grant execute on function public.ab_compter_vue(bigint) to anon, authenticated;

-- Les projets les plus consultés sur les p_jours derniers jours.
create or replace function public.ab_plus_consultes(p_jours integer default 30, p_limite integer default 10)
returns table (bill_id bigint, vues bigint)
language sql stable security definer set search_path = public as $$
  select bill_id, sum(vues)::bigint as vues
  from public.ab_vues_projets
  where jour > current_date - least(greatest(p_jours, 1), 365)
  group by bill_id
  order by sum(vues) desc, bill_id desc
  limit least(greatest(p_limite, 1), 50);
$$;
revoke execute on function public.ab_plus_consultes(integer, integer) from public;
grant execute on function public.ab_plus_consultes(integer, integer) to anon, authenticated;
