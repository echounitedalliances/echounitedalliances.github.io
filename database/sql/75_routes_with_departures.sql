-- =====================================================================
--  Echo United Alliances -- the route count is the routes on the map
--
--  Reported 8 December 2026, after 74: Sonder's page said 89 routes above
--  its map and 87 under it. 74 made both count city pairs, but the headline
--  still added the pairs nothing departs on -- routes opened in the game
--  with no flights (airline_unflown_routes, 39), and flights with no
--  aircraft -- which the map cannot draw. 499 airlines differed that way.
--
--  Now Routes and Destinations count what route_pairs holds: the city pairs
--  with departures, exactly what the map, the route list and the timetable
--  show. The idle pairs are not lost: v_airline_idle_routes still lists them
--  under "Not flying", and the carrier page notes "+N not flying" beside the
--  figure, so an owner comparing with the game's own count can see both.
--
--  route_pairs is rebuilt by echo_build_schedule_summaries() before
--  mv_airline_directory in database/weekly/3_refresh.sql, so the weekly
--  order already suits this.
-- =====================================================================

begin;

-- Routes and destinations: the city pairs it has departures on.
create or replace view public.v_airline_metrics with (security_invoker = on) as
 SELECT a.uid AS airline_uid,
    a.division_code,
    a.carrier_code,
    a.airline_name,
    a.airline_slug,
    a.airline_country,
    COALESCE(f.flight_pairs, 0::bigint) AS flight_pairs,
    COALESCE(rp.routes, 0::bigint) AS routes,
    COALESCE(rp.destinations, 0::bigint) AS destinations,
    COALESCE(ac.fleet_size, 0::bigint) AS fleet_size,
    COALESCE(ac.models, 0::bigint) AS aircraft_types,
    ac.top_model AS most_common_aircraft,
    COALESCE(h.hub_count, 0::bigint) AS hub_count,
    h.hubs,
    f.longest_route_minutes,
    f.cheapest_economy_usd,
    s.last_online_time
   FROM airlines a
     LEFT JOIN LATERAL ( SELECT count(*) AS flight_pairs,
            count(DISTINCT LEAST(fl.origin_iata, fl.destination_iata) || GREATEST(fl.origin_iata, fl.destination_iata)) AS routes,
            count(DISTINCT x.iata) AS destinations,
            max(GREATEST(fl.outbound_duration_minutes, fl.inbound_duration_minutes)) AS longest_route_minutes,
            ( SELECT min(fa.eco_price) AS min
                   FROM flights f2
                     JOIN flight_assignments fa ON fa.flight_id = f2.flight_id
                  WHERE f2.airline_uid = a.uid AND fa.eco_price > 0) AS cheapest_economy_usd
           FROM flights fl
             CROSS JOIN LATERAL ( VALUES (fl.origin_iata), (fl.destination_iata)) x(iata)
          WHERE fl.airline_uid = a.uid) f ON true
     LEFT JOIN LATERAL ( SELECT sum(g.n)::bigint AS fleet_size,
            count(g.aircraft_model) AS models,
            (array_agg(g.aircraft_model ORDER BY g.n DESC, g.aircraft_model)
                 FILTER (WHERE g.aircraft_model IS NOT NULL))[1] AS top_model
           FROM ( SELECT u.aircraft_model, sum(u.n) AS n
                    FROM ( SELECT aircraft.aircraft_model, 1 AS n
                             FROM aircraft
                            WHERE aircraft.airline_uid = a.uid AND NOT aircraft.is_placeholder
                          UNION ALL
                           SELECT i.aircraft_model, i.idle_count
                             FROM aircraft_idle i
                            WHERE i.airline_uid = a.uid) u
                   GROUP BY u.aircraft_model) g) ac ON true
     LEFT JOIN LATERAL ( SELECT count(*) AS hub_count,
            array_agg(airline_hubs.airport_iata ORDER BY airline_hubs.is_major_hub DESC, airline_hubs.airport_iata) AS hubs
           FROM airline_hubs
          WHERE airline_hubs.airline_uid = a.uid) h ON true
     LEFT JOIN LATERAL ( SELECT count(*) AS routes,
            ( SELECT count(DISTINCT y.iata)
                FROM route_pairs p2
                CROSS JOIN LATERAL ( VALUES (p2.airport_a), (p2.airport_b)) y(iata)
               WHERE p2.airline_uid = a.uid) AS destinations
           FROM route_pairs p
          WHERE p.airline_uid = a.uid) rp ON true
     LEFT JOIN airline_stats s ON s.airline_uid = a.uid;

create or replace view public.v_alliance_overview with (security_invoker = on) as
select (select count(*) from public.airlines where airlines.is_published) as airlines,
       (select count(*) from public.divisions) as divisions,
       (select count(*) from public.airports) as airports,
       ((select count(*) from public.aircraft where not aircraft.is_placeholder)
          + (select coalesce(sum(aircraft_idle.idle_count), 0::bigint) from public.aircraft_idle)) as aircraft,
       (select count(*) from public.flights) as flight_pairs,
       (select coalesce(sum(p.departures_per_week), 0)::bigint from public.route_pairs p) as weekly_departures,
       (select count(*) from (select distinct p.airport_a, p.airport_b from public.route_pairs p) x) as routes;

commit;
