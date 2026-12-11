# Echo United Alliances -- build report

Generated 2026-12-11 17:38 UTC by `database/scripts/build_database.py`.

## Row counts

| table | rows |
|---|---:|
| airlines | 739 |
| airports | 2,204 |
| aircraft_models | 79 |
| aircraft | 321,529 |
| flights | 547,020 |
| flight_assignments | 738,055 |
| airline_hubs | 4,348 |
| airline_stats | 40 |

## Data conditions handled

- 8,673 flights depart outside the 0-86399s day and were split into a time of day plus a signed day offset (the raw value is `departure_day_offset * 86400 + departure_daily_seconds`).
- 0 aircraft have cabin ratios that do not sum to 1.0; they are loaded as exported and flagged by `v_aircraft_ratio_anomalies`.
- 0 individual cabin ratios carried float noise just outside [0,1] (worst: -1.37e-17) and were snapped to the boundary.

### fleet

- proxima/aero_riwa: duplicate registration JA611A inside one fleet
- proxima/aero_riwa: duplicate registration JA653A inside one fleet
- proxima/californian_air: duplicate registration N386CA inside one fleet
- proxima/forza: duplicate registration VN-A287 inside one fleet
- proxima/luxury_airlines: duplicate registration A7-AAM inside one fleet
- proxima/luxury_airlines: duplicate registration A7-UYI inside one fleet
- proxima/skyline_west: duplicate registration N244SW inside one fleet
- proxima/skyline_west: duplicate registration N279SW inside one fleet
- aegis/airnara_tg: duplicate registration JA422N inside one fleet
- aegis/aéroquébec: duplicate registration C-SLQG inside one fleet
- aegis/aéroquébec: duplicate registration C-SLQH inside one fleet
- aegis/concordia_cn: duplicate registration B-5676 inside one fleet
- aegis/concordia_cn: duplicate registration B-5678 inside one fleet
- aegis/concordia_cn: duplicate registration B-5679 inside one fleet
- aegis/concordia_cn: duplicate registration B-5681 inside one fleet
- aegis/concordia_cn: duplicate registration B-5670 inside one fleet
- aegis/concordia_cn: duplicate registration B-5672 inside one fleet
- aegis/concordia_cn: duplicate registration B-7606 inside one fleet
- aegis/concordia_cn: duplicate registration B-7607 inside one fleet
- aegis/concordia_cn: duplicate registration B-7610 inside one fleet
- aegis/concordia_cn: duplicate registration B-7611 inside one fleet
- aegis/concordia_cn: duplicate registration B-7613 inside one fleet
- aegis/concordia_cn: duplicate registration B-7617 inside one fleet
- aegis/concordia_cn: duplicate registration B-7619 inside one fleet
- aegis/concordia_cn: duplicate registration B-7620 inside one fleet
- aegis/concordia_cn: duplicate registration B-7624 inside one fleet
- aegis/concordia_cn: duplicate registration B-4003 inside one fleet
- aegis/concordia_cn: duplicate registration B-3492 inside one fleet
- aegis/concordia_cn: duplicate registration B-5971 inside one fleet
- aegis/concordia_cn: duplicate registration B-5972 inside one fleet
- aegis/concordia_cn: duplicate registration B-5973 inside one fleet
- aegis/concordia_cn: duplicate registration B-5975 inside one fleet
- aegis/concordia_cn: duplicate registration B-5976 inside one fleet
- aegis/concordia_cn: duplicate registration B-7826 inside one fleet
- aegis/concordia_cn: duplicate registration B-7827 inside one fleet
- aegis/concordia_cn: duplicate registration B-7828 inside one fleet
- aegis/concordia_cn: duplicate registration B-7829 inside one fleet
- aegis/concordia_cn: duplicate registration B-7830 inside one fleet
- aegis/concordia_cn: duplicate registration B-7831 inside one fleet
- aegis/concordia_cn: duplicate registration B-7832 inside one fleet
- ... and 512 more

### hubs

- 725 airlines had no hubAirports in their roster; their hubs were derived from the base airports of their fleet

### identity

- 737 airlines kept their carrier_code, 2 were assigned one; 503 of 739 carry a division-qualified code because the game code is shared or was once
- proxima/unknown_81846bbb: airline has no name in the export (uid 81846bbb-d6db-4c13-a507-7a1fd8df0cf8)

### livery

- 651 of 739 liveries yield a brand colour; the rest fly white and fall back to the division accent

### roster

- proxima: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- aegis: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- aura: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- elion: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- elysium: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- kyra: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- rhea: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- vilis: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- eos: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases
- uzuri: alliance-object roster - no hubAirports or airlineId for its members; hubs are derived from fleet bases

### schedule

- 70 (airline, flight number, origin, destination) combinations appear on more than one flight_id - players may file the same number twice, so that tuple is indexed but not unique
- all 17674 stopover children resolve to a known flight
- 8,679 routes are opened in the game with no flight on them (airline_unflown_routes); they count as routes, nothing sells

### stats

- member stats exist for 40 of 739 airlines (only Aegis exported members_stats.json)
