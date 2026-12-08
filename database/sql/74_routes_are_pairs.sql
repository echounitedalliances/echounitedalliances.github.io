-- =====================================================================
--  Echo United Alliances -- a route is a city pair, both ways
--
--  Reported 8 December 2026: EUA's page said 508 routes above its map and
--  489 under it, and its owner says 489 is right. The headline counted
--  DIRECTIONS: an airline that files A->B and B->A as two separate flights
--  had that one route counted twice. The map, the route list
--  (v_route_pairs), the opened-but-unflown routes (airline_unflown_routes,
--  matched by pair in build_database.py) and the game all count pairs.
--  334 of 745 airlines were overcounted, 2,368 routes in all, one by 153.
--
--  v_airline_metrics (39) and v_alliance_overview (51) now count unordered
--  pairs. mv_airline_directory and mv_division_summary pick it up on their
--  next refresh (database/weekly/3_refresh.sql).
-- =====================================================================

begin;

-- The route count: city pairs it flies, either way, plus routes opened with none.
create or replace view public.v_airline_metrics with (security_invoker = on) as
 SELECT a.uid AS airline_uid,
    a.division_code,
    a.carrier_code,
    a.airline_name,
    a.airline_slug,
    a.airline_country,
    COALESCE(f.flight_pairs, 0::bigint) AS flight_pairs,
    COALESCE(f.routes, 0::bigint) + COALESCE(u.unflown, 0::bigint) AS routes,
    COALESCE(f.destinations, 0::bigint) AS destinations,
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
     LEFT JOIN LATERAL ( SELECT count(*) AS unflown
           FROM airline_unflown_routes uf
          WHERE uf.airline_uid = a.uid) u ON true
     LEFT JOIN airline_stats s ON s.airline_uid = a.uid;

create or replace view public.v_alliance_overview with (security_invoker = on) as
select (select count(*) from public.airlines where airlines.is_published) as airlines,
       (select count(*) from public.divisions) as divisions,
       (select count(*) from public.airports) as airports,
       ((select count(*) from public.aircraft where not aircraft.is_placeholder)
          + (select coalesce(sum(aircraft_idle.idle_count), 0::bigint) from public.aircraft_idle)) as aircraft,
       (select count(*) from public.flights) as flight_pairs,
       (select coalesce(sum(p.departures_per_week), 0)::bigint from public.route_pairs p) as weekly_departures,
       (select count(distinct least(flights.origin_iata, flights.destination_iata)
                              || greatest(flights.origin_iata, flights.destination_iata))
          from public.flights) as routes;

commit;
