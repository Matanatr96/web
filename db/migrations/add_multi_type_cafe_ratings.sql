-- Multi-type place ratings, 4-mode scoring lenses, and atmosphere metadata.
-- Idempotent: safe to run multiple times without corrupting future hybrid rows.

-- 1. Extend restaurants with multi-select place_types, consumable ratings, and atmosphere metadata.
alter table restaurants add column if not exists place_types text[] not null default '{Restaurant}';
alter table restaurants add column if not exists drinks      numeric(4,2);
alter table restaurants add column if not exists dessert     numeric(4,2);
alter table restaurants add column if not exists sound_level text;
alter table restaurants add column if not exists vibe_tags   text[] not null default '{}';

create index if not exists restaurants_place_types_idx on restaurants using gin (place_types);
create index if not exists restaurants_vibe_tags_idx   on restaurants using gin (vibe_tags);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_sound_level_check'
  ) then
    alter table restaurants
      add constraint restaurants_sound_level_check
      check (sound_level is null or sound_level in ('Quiet', 'Moderate', 'Lively', 'Loud'));
  end if;
end $$;

-- 2. Extend restaurant_visits with drinks and dessert ratings.
alter table restaurant_visits add column if not exists drinks  numeric(4,2);
alter table restaurant_visits add column if not exists dessert numeric(4,2);

-- 3. Create vibe_tags catalog table with public read RLS and default seeds.
create table if not exists vibe_tags (
  id   bigserial primary key,
  name text not null unique
);

alter table vibe_tags enable row level security;

drop policy if exists "Public can read vibe_tags" on vibe_tags;
create policy "Public can read vibe_tags"
  on vibe_tags for select
  using (true);

insert into vibe_tags (name) values
  ('Study / Work'),
  ('Cozy'),
  ('Date Night'),
  ('Good Seating'),
  ('Group Hang')
on conflict (name) do nothing;

-- 4. Seed 'Pastries' into cuisines catalog.
insert into cuisines (name) values ('Pastries')
on conflict (name) do nothing;

-- 5. Copy food -> dessert for unmigrated legacy Dessert rows, and food -> drinks
--    for unmigrated legacy Drink / pure-Cafe rows on both restaurants and visits.
--    Runs BEFORE Step 6 rewrites legacy category/place_types and BEFORE Step 7
--    strips the legacy 'Cafe' cuisine, so re-running this migration later will
--    never copy food into intentionally skipped drinks/dessert on new hybrid rows.

-- 5a. Legacy unmigrated Dessert rows (still carrying default place_types = '{Restaurant}').
update restaurants r
set dessert = r.food
where r.category = 'Dessert'
  and r.place_types = array['Restaurant']::text[]
  and r.dessert is null
  and r.food is not null;

update restaurant_visits v
set dessert = v.food
from restaurants r
where v.restaurant_id = r.id
  and r.category = 'Dessert'
  and r.place_types = array['Restaurant']::text[]
  and v.dessert is null
  and v.food is not null;

-- 5b. Legacy unmigrated Drink rows (category = 'Drink') and pure-Cafe rows
--     (legacy 'Cafe' cuisine with no non-Cafe cuisines, or unmigrated category = 'Cafe').
update restaurants r
set drinks = r.food
where (
    r.category = 'Drink'
    or (
      r.category in ('Food', 'Cafe')
      and exists (
        select 1 from restaurant_cuisines rc
        where rc.restaurant_id = r.id and rc.cuisine_name = 'Cafe'
      )
      and not exists (
        select 1 from restaurant_cuisines rc2
        where rc2.restaurant_id = r.id and rc2.cuisine_name <> 'Cafe'
      )
    )
    or (
      r.category = 'Cafe'
      and r.place_types = array['Restaurant']::text[]
      and not exists (
        select 1 from restaurant_cuisines rc3
        where rc3.restaurant_id = r.id and rc3.cuisine_name <> 'Cafe'
      )
    )
  )
  and r.drinks is null
  and r.food is not null;

update restaurant_visits v
set drinks = v.food
from restaurants r
where v.restaurant_id = r.id
  and (
    r.category = 'Drink'
    or (
      r.category in ('Food', 'Cafe')
      and exists (
        select 1 from restaurant_cuisines rc
        where rc.restaurant_id = r.id and rc.cuisine_name = 'Cafe'
      )
      and not exists (
        select 1 from restaurant_cuisines rc2
        where rc2.restaurant_id = r.id and rc2.cuisine_name <> 'Cafe'
      )
    )
    or (
      r.category = 'Cafe'
      and r.place_types = array['Restaurant']::text[]
      and not exists (
        select 1 from restaurant_cuisines rc3
        where rc3.restaurant_id = r.id and rc3.cuisine_name <> 'Cafe'
      )
    )
  )
  and v.drinks is null
  and v.food is not null;

-- 6. Backfill place_types (and sync legacy category) from category + 'Cafe' cuisine.

-- 6a. Rows tagged with the legacy 'Cafe' cuisine.
update restaurants r
set
  place_types = case
    when r.category = 'Dessert' then array['Cafe', 'Dessert']::text[]
    when r.category = 'Drink'   then array['Cafe']::text[]
    when r.category = 'Food' and exists (
      select 1 from restaurant_cuisines rc2
      where rc2.restaurant_id = r.id and rc2.cuisine_name <> 'Cafe'
    ) then array['Cafe', 'Restaurant']::text[]
    else array['Cafe']::text[]
  end,
  category = 'Cafe'
where exists (
  select 1 from restaurant_cuisines rc
  where rc.restaurant_id = r.id and rc.cuisine_name = 'Cafe'
);

-- 6b. Remaining legacy category rows without 'Cafe' cuisine.
update restaurants
set place_types = array['Restaurant']::text[],
    category    = 'Restaurant'
where category = 'Food';

update restaurants
set place_types = array['Bar']::text[],
    category    = 'Bar'
where category = 'Drink';

update restaurants
set place_types = array['Dessert']::text[]
where category = 'Dessert'
  and place_types = array['Restaurant']::text[];

update restaurants
set place_types = array['Cafe']::text[]
where category = 'Cafe'
  and place_types = array['Restaurant']::text[];

-- 7. Strip 'Cafe' from cuisines now that Cafe is a first-class Place Type.
delete from restaurant_cuisines where cuisine_name = 'Cafe';
delete from cuisines where name = 'Cafe';
