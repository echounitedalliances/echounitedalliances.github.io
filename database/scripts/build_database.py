#!/usr/bin/env python3
"""Echo United Alliances -- JSON exports to relational CSV.

Reads divisions/<division>/members.json plus every
divisions/<division>/members/<airline>/{info,flights,aircrafts}.json produced by
divisions/scrape_members.py, and writes database/csv/*.csv ready for
database/sql/02_load_from_csv.sql.

Re-runnable: it always rewrites the whole csv/ directory from the JSON, and
writes database/reports/build_report.md with row counts and every integrity
problem it had to work around.

    python database/scripts/build_database.py
"""

import csv
import json
import os
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIVISIONS_DIR = os.path.join(ROOT, "divisions")
OUT_DIR = os.path.join(ROOT, "database", "csv")
REPORT = os.path.join(ROOT, "database", "reports", "build_report.md")

# Fixed order and two-letter tags. "Elion" and "Elysium" both start "EL", so the
# tags are assigned by hand rather than derived.
DIVISIONS = [
    # Renamed Lior on 30 October 2026. The code stays "proxima" -- it is the
    # URL, the roster folder and part of every carrier code -- and only the
    # name people read changed.
    ("proxima", "Lior",    "PX"),
    ("aegis",   "Aegis",   "AG"),
    ("aura",    "Aura",    "AU"),
    ("elion",   "Elion",   "EN"),
    ("elysium", "Elysium", "EY"),
    ("kyra",    "Kyra",    "KY"),
    ("rhea",    "Rhea",    "VH"),
    ("vilis",   "Vilis",   "VS"),
    # Opened 2 October 2026. Appended rather than slotted in alphabetically:
    # this list is the scrape order, and moving anyone would change who wins a
    # shared carrier code. EO keeps the rule 2_merge.sql relies on -- every
    # tag holds a letter that is not a hex digit (O).
    ("eos",     "Eos",     "EO"),
    # Opened 30 October 2026, the tenth. UZ holds non-hex letters (U, Z).
    ("uzuri",   "Uzuri",   "UZ"),
]
# The order the divisions are LISTED in, which is group policy and has nothing
# to do with the order above -- that one is the scrape order, and reordering it
# would change which airline wins a shared carrier code in resolve_identity().
# Kept in step with database/sql/16_division_policy.sql; change both together.
DISPLAY_ORDER = ["kyra", "aegis", "elysium", "proxima", "rhea", "vilis", "elion", "aura", "eos", "uzuri"]
assert sorted(DISPLAY_ORDER) == sorted(d for d, _, _ in DIVISIONS),     "DISPLAY_ORDER and DIVISIONS name different divisions"

DIV_TAG = {d: tag for d, _, tag in DIVISIONS}
DIV_NAME = {d: name for d, name, _ in DIVISIONS}

CABINS = [
    # cabin_code, cabin_name, sort_order, source prefix in the export
    ("ECONOMY",         "Economy",         1, "eco"),
    ("PREMIUM_ECONOMY", "Premium Economy", 2, "premEco"),
    ("BUSINESS",        "Business",        3, "biz"),
    ("FIRST",           "First",           4, "first"),
]

SECONDS_PER_DAY = 86400

notes = defaultdict(list)      # category -> list of human-readable strings
counts = Counter()


def note(category, message):
    notes[category].append(message)


# ------------------------------------------------------------------ helpers

def slugify(name, uid):
    """Same rule as divisions/scrape_members.py, so folder names and slugs agree."""
    norm = unicodedata.normalize("NFKC", name or "").strip().lower()
    out = []
    for ch in norm:
        if ch.isalnum() or unicodedata.category(ch) in ("Mn", "Mc"):
            out.append(ch)
        else:
            out.append("_")
    slug = "".join(out)
    while "__" in slug:
        slug = slug.replace("__", "_")
    slug = slug.strip("_")
    return slug or "unknown_" + uid[:8]


def norm_departure(raw):
    """Split a raw departure value into (seconds after local midnight, day offset).

    db_notes.md says departureDailyTimestamp is seconds after 00:00 local at the
    origin. The Echo export carries values from -47400 to 209700 - stopover legs
    that spill onto the previous or following day - so the value is split into a
    normalised time of day plus a signed day offset, and the original is kept.
    """
    if raw is None:
        return None, None
    day_offset, seconds = divmod(int(raw), SECONDS_PER_DAY)   # floor division: -1, 39000
    return seconds, day_offset


def iso(value):
    return value or ""


def clamp_ratio(v):
    """Cabin ratios carry float noise: 16 values land just outside [0,1], the
    worst being -1.37e-17. Snap those to the boundary; anything genuinely out of
    range is left alone so the database rejects it loudly."""
    if v is None:
        return 0
    v = float(v)
    if -1e-9 < v < 0:
        counts["ratio_clamped"] += 1
        return 0.0
    if 1 < v < 1 + 1e-9:
        counts["ratio_clamped"] += 1
        return 1.0
    return v


def half_up(x):
    """round() is banker's rounding; fares need the ordinary kind."""
    return int(x + 0.5) if x >= 0 else -int(-x + 0.5)


def writer(name, header):
    path = os.path.join(OUT_DIR, name)
    fh = open(path, "w", newline="", encoding="utf-8")
    w = csv.writer(fh, lineterminator="\n")
    w.writerow(header)
    return fh, w


# ------------------------------------------------------------------- load

def load_rosters():
    """Return {division: {uid: roster_record}} for the extra fields the roster carries."""
    rosters = {}
    for div, _, _ in DIVISIONS:
        path = os.path.join(DIVISIONS_DIR, div, "members.json")
        data = json.load(open(path, encoding="utf-8"))
        if isinstance(data, dict):
            data = [data]
        by_uid = {}
        if data and isinstance(data[0], dict) and "allianceMemberUidList" in data[0]:
            # Alliance-object form (Proxima): no per-airline detail at all.
            alliance = data[0]
            rosters[div] = {"_alliance": alliance, "_members": {}}
            note("roster", f"{div}: alliance-object roster - no hubAirports or airlineId "
                           "for its members; hubs are derived from fleet bases")
            continue
        for r in data:
            if isinstance(r, dict) and r.get("uid"):
                by_uid[r["uid"]] = r
        rosters[div] = {"_alliance": None, "_members": by_uid}
    return rosters


def load_stats():
    stats = {}
    for div, _, _ in DIVISIONS:
        path = os.path.join(DIVISIONS_DIR, div, "members_stats.json")
        if not os.path.exists(path):
            continue
        for r in json.load(open(path, encoding="utf-8")):
            if r.get("uid"):
                stats[r["uid"]] = r
    return stats



# -------------------------------------------------------------------- liveries

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _lum(h):
    r, g, b = int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255


def _sat(h):
    r, g, b = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    mx, mn = max(r, g, b), min(r, g, b)
    return 0 if mx == 0 else (mx - mn) / mx


def brand_color(livery):
    """The colour a person would call this airline's.

    The game has no logo images -- an airline's identity is a livery: a set of
    named colours plus a chosen tail mark. Tail colour alone is not it; 283 of
    602 airlines fly a white tail. So this walks tail, winglet, engine,
    fuselage and then the livery's own named layers, and takes the first that
    reads as a brand rather than as paint: not near-white, not near-black, and
    saturated enough to be a colour at all. Failing that it accepts anything
    that is not white, and failing that returns None and the division accent
    stands in.
    """
    if not livery:
        return None
    cands = []
    for k in ("tailColor", "wingletColor", "engineColor", "fuselageColor"):
        v = livery.get(k)
        if v and HEX_RE.match(v):
            cands.append(v.upper())
    for layer in (livery.get("layerColors") or []):
        v = (layer or {}).get("color")
        if v and HEX_RE.match(v):
            cands.append(v.upper())
    for v in cands:
        if 0.10 < _lum(v) < 0.92 and _sat(v) > 0.25:
            return v
    for v in cands:
        if _lum(v) < 0.92:
            return v
    return None


def load_airlines(rosters):
    """One record per airline folder, in division then folder order."""
    airlines = []
    for div, _, _ in DIVISIONS:
        base = os.path.join(DIVISIONS_DIR, div, "members")
        for folder in sorted(os.listdir(base)):
            p = os.path.join(base, folder)
            if not os.path.isdir(p):
                continue
            info = json.load(open(os.path.join(p, "info.json"), encoding="utf-8"))
            lp = os.path.join(p, "livery.json")
            livery = json.load(open(lp, encoding="utf-8")) if os.path.exists(lp) else None
            airlines.append({
                "uid": info["uid"],
                "division": div,
                "folder": folder,
                "livery": livery,
                "brand_color": brand_color(livery),
                "name": (info.get("name") or "").strip(),
                "raw_name": info.get("name"),
                # The schema holds two-character IATA-style codes. The game
                # lets a player set something else (Tez Air Express chose
                # "L", October 2026); that is treated like no code at all.
                "code": (lambda c: c if re.fullmatch(r"[A-Z0-9]{2}", c) else None)(
                    (info.get("code") or "").strip().upper()),
                "country": (info.get("country") or "").strip().upper() or None,
                "path": p,
                "mtime": os.path.getmtime(p),
                "roster": rosters[div]["_members"].get(info["uid"], {}),
            })
    return dedupe_by_uid(airlines)


def dedupe_by_uid(airlines):
    """One record per PLAYER, not per folder: the uid is the identity.

    A folder is named after the airline, so renaming one mid-run leaves two
    folders for the same player -- the first pass writes the old name, the
    gap-fill pass writes the new one. It happened on 10 December 2026
    (Asianian / EJet Asiana in Rhea, folders four minutes apart) and stopped
    the whole load: 1_stage could not put a unique index on airlines.uid.

    Moving last week's folders aside only covers a rename BETWEEN runs. This
    covers one DURING a run, which a daily unattended run will meet sooner or
    later. The newest folder wins, being the one the game answered with last.
    """
    by_uid = {}
    for a in airlines:
        seen = by_uid.get(a["uid"])
        if seen is None or a["mtime"] > seen["mtime"]:
            by_uid[a["uid"]] = a
    if len(by_uid) != len(airlines):
        for a in airlines:
            if by_uid[a["uid"]] is not a:
                print(f"      {a['division']}/{a['folder']}: a stale folder for the same player as "
                      f"{by_uid[a['uid']]['folder']} (renamed mid-scrape); ignoring the older one")
    # The original order is kept exactly, by filtering rather than re-sorting:
    # carrier codes are assigned in this order and are meant to be sticky, so
    # reordering could hand established airlines each other's codes.
    return [a for a in airlines if by_uid[a["uid"]] is a]


CARRIER_LEDGER = os.path.join(ROOT, "database", "reference", "carrier_codes.json")


def assign_carrier_codes(airlines):
    """A globally unique code for flight designators -- and a stable one.

    The game's own airlineCode is not unique - 136 codes are shared, and three
    airlines called Emirates sit in Elysium alone, so the division tag is not
    enough on its own either. Escalate only as far as needed:
        EK  -> unique already
        EKEY -> code shared across divisions
        EKEY2 -> code shared inside one division

    This used to be worked out from scratch on every build, numbering each
    collision group by uid. That made an airline's code a function of who ELSE
    was in the group that week: on 16 September 80 carriers would have changed
    code, and 59 of them had done nothing at all -- Scotland Air would have lost
    bare SC because a newcomer also chose SC, Vaultera would have gone from VTPX
    to VT because the other VT left. A code is what sits on the departure board
    and on a booked ticket, so that churn is not cosmetic.

    So codes are sticky, remembered in database/reference/carrier_codes.json:

      1. an airline keeps the code it had, provided the player has not changed
         their own in-game code -- if they rebranded, the code follows them --
         and it is still in the division the code was assigned in;
      2. everyone else is assigned by the rule above, around the codes held.

    A move between divisions gives the airline a new code, by the owner's
    decision of 16 September 2026. The division tag is part of the code, and
    keeping it through a move left Starliner flying in Kyra as SRVH -- VH being
    Rhea's tag -- alongside three others wearing a division they had left.

    The incumbent keeps a bare code when a newcomer arrives sharing it; the
    newcomer is the one who gets qualified. Departed airlines stay in the
    ledger but reserve nothing, so a returning airline gets its old code back
    only if it is still free.
    """
    ledger = {}
    if os.path.exists(CARRIER_LEDGER):
        ledger = json.load(open(CARRIER_LEDGER, encoding="utf-8"))

    base_of = lambda a: a["code"] or "ZZ"
    shared = Counter(base_of(a) for a in airlines)
    taken = {}
    kept = 0
    for a in sorted(airlines, key=lambda x: x["uid"]):
        prev = ledger.get(a["uid"])
        # E00001/F00001 are the placeholder codes the weekly merge gives a
        # retired airline (database/weekly/2_merge.sql); an airline coming back
        # must get a real code, never inherit one of those.
        if (prev and prev.get("carrier_code") and prev.get("airline_code") == base_of(a)
                and prev.get("division") == a["division"]
                and not re.fullmatch(r"[EF][0-9]{5}", prev["carrier_code"])
                and prev["carrier_code"] not in taken):
            a["carrier_code"] = prev["carrier_code"]
            taken[a["carrier_code"]] = a["uid"]
            kept += 1

    fresh = 0
    for a in sorted(airlines, key=lambda x: x["uid"]):
        if a.get("carrier_code"):
            continue
        base, tag = base_of(a), DIV_TAG[a["division"]]
        candidates = ([base] if shared[base] == 1 else []) + [f"{base}{tag}"] +                      [f"{base}{tag}{n}" for n in range(1, 1000)]
        a["carrier_code"] = next(c for c in candidates if c not in taken)
        taken[a["carrier_code"]] = a["uid"]
        fresh += 1

    seen = {}
    for a in airlines:
        cc = a["carrier_code"]
        if cc in seen:
            raise SystemExit(f"carrier_code collision: {cc} on {a['uid']} and {seen[cc]}")
        seen[cc] = a["uid"]

    # Current airlines overwrite their entries; departed ones are left as they
    # were, so their code can be handed back if they return.
    for a in airlines:
        ledger[a["uid"]] = {"carrier_code": a["carrier_code"], "airline_code": base_of(a),
                            "division": a["division"], "airline_name": a["name"] or None}
    os.makedirs(os.path.dirname(CARRIER_LEDGER), exist_ok=True)
    json.dump(dict(sorted(ledger.items())), open(CARRIER_LEDGER, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1, sort_keys=True)

    escalated = sum(1 for a in airlines if a["carrier_code"] != base_of(a))
    note("identity", f"{kept} airlines kept their carrier_code, {fresh} were assigned one; "
                     f"{escalated} of {len(airlines)} carry a division-qualified code because "
                     "the game code is shared or was once")


# -------------------------------------------------------------------- main

def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)

    rosters = load_rosters()
    stats = load_stats()
    airlines = load_airlines(rosters)
    assign_carrier_codes(airlines)
    print(f"{len(airlines)} airlines", file=sys.stderr)

    airports = set()
    models = set()
    fleet_ids = set()            # every real aircraftId
    placeholder_aircraft = {}    # aircraftId -> airline_uid, for assigned-but-sold airframes
    reg_seen = defaultdict(set)

    # ---- divisions ----
    fh, w = writer("divisions.csv", [
        "division_code", "division_name", "sort_order", "alliance_uid", "alliance_name",
        "alliance_description", "alliance_type", "alliance_logo", "alliance_logo_color",
        "created_time", "leader_uid",
    ])
    for div, name, _ in DIVISIONS:
        al = rosters[div]["_alliance"]
        w.writerow([
            div, name, DISPLAY_ORDER.index(div) + 1,
            iso(al and al.get("allianceId")), iso(al and al.get("allianceName")),
            iso(al and al.get("allianceDescription")), iso(al and al.get("allianceType")),
            iso(al and al.get("allianceLogo")), iso(al and al.get("allianceLogoColor")),
            iso(al and al.get("createdTime")), iso(al and al.get("leaderUid")),
        ])
    fh.close()

    # ---- airlines ----
    leader_uids = {rosters[d]["_alliance"]["leaderUid"]
                   for d, _, _ in DIVISIONS if rosters[d]["_alliance"]}
    fh_air, w_air = writer("airlines.csv", [
        "uid", "division_code", "airline_code", "carrier_code", "airline_name",
        "airline_slug", "airline_country", "airline_handle", "flagship_aircraft_model",
        "extra_special_livery_slot", "version_string", "claim_profit_time",
        "is_division_leader",
    ])
    for a in airlines:
        r = a["roster"]
        if not a["name"]:
            note("identity", f"{a['division']}/{a['folder']}: airline has no name in the "
                             f"export (uid {a['uid']})")
        w_air.writerow([
            a["uid"], a["division"], iso(a["code"]), a["carrier_code"], a["raw_name"] or "",
            a["folder"], iso(a["country"]), iso(r.get("airlineId")),
            iso(r.get("flagshipAircraftModel")),
            r.get("extraSpecialLiverySlot") if r.get("extraSpecialLiverySlot") is not None else "",
            iso(r.get("versionString")), iso(r.get("claimProfitTime")),
            "true" if a["uid"] in leader_uids else "false",
        ])
    fh_air.close()
    counts["airlines"] = len(airlines)

    # ---- liveries ----
    # The game has no logo image to download. What it has is a livery: the
    # colours an airline paints its aircraft, plus which tail mark it wears.
    # That is the closest thing to a brand, and it is far more specific than
    # the eight division accents -- 261 distinct brand colours across 602
    # carriers.
    fh_lv, w_lv = writer("airline_liveries.csv", [
        "airline_uid", "livery_type", "brand_color", "tail_color", "fuselage_color",
        "winglet_color", "engine_color", "tail_logo_type", "tail_logo_color",
    ])
    with_brand = 0
    for a in airlines:
        lv = a.get("livery")
        if not lv:
            continue
        if a.get("brand_color"):
            with_brand += 1
        w_lv.writerow([
            a["uid"], iso(lv.get("liveryTypeName")), iso(a.get("brand_color")),
            iso(lv.get("tailColor")), iso(lv.get("fuselageColor")),
            iso(lv.get("wingletColor")), iso(lv.get("engineColor")),
            iso(lv.get("tailLogoType")), iso(lv.get("tailLogoColor")),
        ])
    fh_lv.close()
    counts["airline_liveries"] = sum(1 for a in airlines if a.get("livery"))
    note("livery", f"{with_brand} of {counts['airline_liveries']} liveries yield a brand "
                   "colour; the rest fly white and fall back to the division accent")

    # ---- fleet ----
    # Slimmed 2 October 2026. Cabin products, pitches, engine/winglet/eyemask
    # options, background image and weekly flight time are no longer loaded:
    # nothing in the database or the site read them, and they were a third of
    # every aircraft row. They are still in the scrape on disk.
    #
    # And only airframes that fly are written as rows. An idle one -- 29% of
    # the fleet, 27,398 of them one airline's -- is only ever counted, so it
    # goes into aircraft_idle as a count per airline and type. Rows are held
    # until the schedule has been read, since that is what says which fly.
    fh_ac, w_ac = writer("aircraft.csv", [
        "aircraft_id", "airline_uid", "aircraft_model", "registration", "delivery_date",
        "hub_airport_iata", "eco_ratio", "prem_eco_ratio", "biz_ratio", "first_ratio",
        "is_placeholder",
    ])
    fleet_rows = []
    for a in airlines:
        for ac in json.load(open(os.path.join(a["path"], "aircrafts.json"), encoding="utf-8")):
            aid = ac["aircraftId"]
            fleet_ids.add(aid)
            model = ac.get("aircraftModel")
            if model:
                models.add(model)
            hub = (ac.get("hubAirport") or "").strip().upper()
            if hub in ("", "EMPTY", "NONE"):
                hub = None
            else:
                airports.add(hub)
            reg = ac.get("registration") or ""
            if reg in reg_seen[a["uid"]]:
                note("fleet", f"{a['division']}/{a['folder']}: duplicate registration "
                              f"{reg} inside one fleet")
            reg_seen[a["uid"]].add(reg)
            ratios = [clamp_ratio(ac.get(k)) for k in
                      ("ecoRatio", "premEcoRatio", "bizRatio", "firstRatio")]
            if not (0.999 <= sum(ratios) <= 1.001):
                counts["ratio_off"] += 1
            fleet_rows.append([
                aid, a["uid"], model or "", reg, iso(ac.get("deliveryDate")), iso(hub),
                ratios[0], ratios[1], ratios[2], ratios[3], "false",
            ])
            counts["aircraft"] += 1

    # ---- schedule ----
    fh_f, w_f = writer("flights.csv", [
        "flight_id", "airline_uid", "outbound_flight_number", "inbound_flight_number",
        "origin_iata", "destination_iata", "departure_daily_seconds",
        "departure_day_offset", "outbound_duration_minutes",
        "inbound_duration_minutes", "turnaround_offset_slots", "is_stopover",
        "child_stopover_flight_id",
    ])
    fh_as, w_as = writer("flight_assignments.csv", [
        "flight_id", "aircraft_id", "operating_days_per_week", "operating_days_mask",
        # The game has exactly four cabins, always. As a child table that was
        # 1.64M rows and 266MB; as columns it is 411k rows and a few more ints.
        "eco_price", "prem_eco_price", "biz_price", "first_price",
        "eco_seats", "prem_eco_seats", "biz_seats", "first_seats",
        "eco_weekly_seats", "prem_eco_weekly_seats", "biz_weekly_seats",
        "first_weekly_seats",
    ])

    flight_ids = set()
    flying_ids = set()                # airframes on at least one assignment
    flown_pairs = defaultdict(set)    # uid -> city pairs it has a flight on
    child_refs = set()
    route_key = Counter()
    pending_assignments = []          # rows whose aircraft is not in any fleet

    for a in airlines:
        for f in json.load(open(os.path.join(a["path"], "flights.json"), encoding="utf-8")):
            fid = f["flightId"]
            flight_ids.add(fid)
            o = (f.get("originAirport") or "").strip().upper()
            dst = (f.get("destinationAirport") or "").strip().upper()
            airports.add(o)
            airports.add(dst)
            secs, day_off = norm_departure(f.get("departureDailyTimestamp"))
            if day_off:
                counts["departure_rolled"] += 1
            child = f.get("childStopoverFlightId")
            if child:
                child_refs.add(child)
            route_key[(a["uid"], f["outboundFlightNumber"], o, dst)] += 1
            flown_pairs[a["uid"]].add(frozenset((o, dst)))
            w_f.writerow([
                fid, a["uid"], f["outboundFlightNumber"], f["inboundFlightNumber"],
                o, dst, secs, day_off,
                f.get("outboundFlightDuration"), f.get("inboundFlightDuration"),
                f.get("turnaroundOffset") or 0,
                "true" if str(f.get("isStopover")).upper() == "TRUE" else "false",
                iso(child),
            ])
            counts["flights"] += 1

            for aid, asg in (f.get("aircraftAssignments") or {}).items():
                dows = sorted({int(x) for x in (asg.get("dowList") or [])})
                ndays = len(dows)
                row = (fid, aid, ndays, asg.get("flightProfit"), dows, asg, a["uid"])
                if aid not in fleet_ids:
                    pending_assignments.append(row)
                    continue
                write_assignment(w_as, row)
                flying_ids.add(aid)
                counts["assignments"] += 1
                counts["assignment_days"] += ndays
                counts["fares"] += len(CABINS)

    # Assignments naming an airframe that no longer exists in any fleet: the plane
    # was sold or retired after the schedule was filed. Dropping them would lose
    # real, sellable seats, so a placeholder airframe stands in for each one.
    for row in pending_assignments:
        aid, owner = row[1], row[6]
        if aid not in placeholder_aircraft:
            placeholder_aircraft[aid] = owner
            w_ac.writerow([
                aid, owner, "Unknown", f"PLACEHOLDER-{aid[:8]}", "", "",
                1, 0, 0, 0, "true",
            ])
            counts["aircraft"] += 1
            models.add("Unknown")
        write_assignment(w_as, row)
        counts["assignments"] += 1
        counts["assignment_days"] += row[2]
        counts["fares"] += len(CABINS)
    if placeholder_aircraft:
        note("fleet", f"{len(placeholder_aircraft)} aircraft are rostered onto flights but "
                      f"absent from every fleet export ({len(pending_assignments)} assignments); "
                      "placeholder airframes were created so the seats stay sellable")

    # The fleet: a row for every airframe that flies, a count for the rest. A
    # model-less airframe keeps its row, since a count needs a type to hang on.
    idle = Counter()
    for row in fleet_rows:
        if row[0] in flying_ids or not row[2]:
            w_ac.writerow(row)
        else:
            idle[(row[1], row[2])] += 1
    fh_idle, w_idle = writer("aircraft_idle.csv", ["airline_uid", "aircraft_model", "idle_count"])
    for (uid, model), n in sorted(idle.items()):
        w_idle.writerow([uid, model, n])
    fh_idle.close()
    counts["aircraft_idle"] = sum(idle.values())
    note("fleet", f"{counts['aircraft_idle']:,} of {counts['aircraft']:,} airframes fly nothing "
                  f"and are loaded as {len(idle):,} per-type counts (aircraft_idle), not rows")

    fh_ac.close(); fh_f.close(); fh_as.close()

    dup_routes = sum(1 for v in route_key.values() if v > 1)
    if dup_routes:
        note("schedule", f"{dup_routes} (airline, flight number, origin, destination) "
                         "combinations appear on more than one flight_id - players may file "
                         "the same number twice, so that tuple is indexed but not unique")
    missing_children = child_refs - flight_ids
    if missing_children:
        note("schedule", f"{len(missing_children)} childStopoverFlightId values point at a "
                         "flight that is not in the export")
    else:
        note("schedule", f"all {len(child_refs)} stopover children resolve to a known flight")

    # ---- routes opened with no flight on them ----
    # The game counts an airline's routes from player_route_data (routes.json),
    # and a route can be opened there with no flight -- Tsuki Airways had 92
    # routes and flights on 81. Only those are written: a flown pair is already
    # in flights. Read since 4 October 2026; older scrapes have no routes.json.
    fh_r, w_r = writer("airline_unflown_routes.csv", ["airline_uid", "origin_iata", "destination_iata"])
    seen_r = set()
    for a in airlines:
        path = os.path.join(a["path"], "routes.json")
        if not os.path.exists(path):
            continue
        for r in json.load(open(path, encoding="utf-8")):
            o = (r.get("originAirport") or "").strip().upper()
            dst = (r.get("destinationAirport") or "").strip().upper()
            if not (len(o) == 3 and o.isalpha() and len(dst) == 3 and dst.isalpha()) or o == dst:
                continue
            pair = frozenset((o, dst))
            if pair in flown_pairs[a["uid"]] or (a["uid"], pair) in seen_r:
                continue
            seen_r.add((a["uid"], pair))
            airports.update((o, dst))
            w_r.writerow([a["uid"], o, dst])
            counts["unflown_routes"] += 1
    fh_r.close()
    note("schedule", f"{counts['unflown_routes']:,} routes are opened in the game with no flight "
                     "on them (airline_unflown_routes); they count as routes, nothing sells")

    # ---- dimensions ----
    fh, w = writer("airports.csv", ["iata_code"])
    for code in sorted(airports):
        if len(code) == 3 and code.isalpha():
            w.writerow([code])
            counts["airports"] += 1
        else:
            note("airports", f"ignored malformed airport code {code!r}")
    fh.close()

    fh, w = writer("aircraft_models.csv", ["aircraft_model", "manufacturer"])
    for m in sorted(models):
        w.writerow([m, m.split()[0] if m and m != "Unknown" else ""])
        counts["aircraft_models"] += 1
    fh.close()

    fh, w = writer("cabin_classes.csv",
                   ["cabin_code", "cabin_name", "sort_order", "source_key_prefix"])
    for row in CABINS:
        w.writerow(row)
    fh.close()

    # ---- hubs ----
    fh, w = writer("airline_hubs.csv",
                   ["airline_uid", "airport_iata", "is_major_hub", "hub_source"])
    derived_for = 0
    for a in airlines:
        roster_hubs = [h.strip().upper() for h in (a["roster"].get("hubAirports") or [])
                       if h and h.strip().upper() in airports]
        major = (stats.get(a["uid"], {}).get("majorHubAirport") or "").strip().upper() or None
        if roster_hubs:
            source = "roster"
            hubs = roster_hubs
        else:
            # Proxima carries no hubAirports. Fleet bases are the game's own answer
            # to "where does this airline operate from", so they stand in until a
            # roster export for Proxima exists.
            hubs = sorted({r for r in fleet_hubs(a) if r})
            source = "derived_from_fleet"
            if hubs:
                derived_for += 1
        for h in hubs:
            w.writerow([a["uid"], h, "true" if h == major else "false", source])
            counts["hubs"] += 1
    fh.close()
    note("hubs", f"{derived_for} airlines had no hubAirports in their roster; their hubs were "
                 "derived from the base airports of their fleet")

    # ---- stats ----
    fh, w = writer("airline_stats.csv", [
        "airline_uid", "num_aircraft", "num_routes", "num_flights",
        "flagship_aircraft_model", "major_hub_iata", "last_online_time",
    ])
    known = {a["uid"] for a in airlines}
    for uid, s in stats.items():
        if uid not in known:
            continue
        hub = (s.get("majorHubAirport") or "").strip().upper()
        w.writerow([uid, s.get("numAircraft"), s.get("numRoutes"), s.get("numFlights"),
                    iso(s.get("flagshipAircraft")), hub if hub in airports else "",
                    iso(s.get("lastOnlineTime"))])
        counts["stats"] += 1
    fh.close()
    note("stats", f"member stats exist for {counts['stats']} of {len(airlines)} airlines "
                  "(only Aegis exported members_stats.json)")

    write_report()
    print("csv written to", OUT_DIR, file=sys.stderr)
    for k in ("airlines", "airports", "aircraft", "flights", "assignments",
              "assignment_days", "fares", "hubs"):
        print(f"  {k:18} {counts[k]:>9,}", file=sys.stderr)
    return 0


_fleet_hub_cache = {}


def fleet_hubs(airline):
    """Base airports of an airline's fleet, read once per airline."""
    if airline["uid"] in _fleet_hub_cache:
        return _fleet_hub_cache[airline["uid"]]
    hubs = set()
    for ac in json.load(open(os.path.join(airline["path"], "aircrafts.json"), encoding="utf-8")):
        h = (ac.get("hubAirport") or "").strip().upper()
        if h and h not in ("EMPTY", "NONE") and len(h) == 3 and h.isalpha():
            hubs.add(h)
    _fleet_hub_cache[airline["uid"]] = hubs
    return hubs


def write_assignment(w_as, row):
    fid, aid, ndays, profit, dows, asg, _owner = row
    # The operating weekdays as a 7-bit mask, bit 0 = Monday. One smallint
    # replaces a row per day: 1.8M rows and 235MB of index become one column.
    # dowList 0 is Monday, checked in the game on 22 September 2026: SR 1203
    # IAH-SLC, filed [4] with no rollover, flies Fridays. A member's site that
    # reads 0 as Sunday shows every non-daily flight a day early.
    mask = 0
    for d in dows:
        mask |= 1 << d

    prices, per_dep, weekly = [], [], []
    for _code, _name, _order, prefix in CABINS:
        w = int(asg.get(prefix + "Pax") or 0)
        # 611 fares are exported as floats (479.2694...). Prices are whole
        # dollars everywhere else in the game, so they round half up.
        p = half_up(float(asg.get(prefix + "Price") or 0))
        # The exported *Pax figure pools the whole week AND both directions.
        weekly.append(w)
        per_dep.append(half_up(w / (ndays * 2)) if ndays else 0)
        prices.append(p)

    w_as.writerow([fid, aid, ndays, mask] + prices + per_dep + weekly)


def write_report():
    lines = [
        "# Echo United Alliances -- build report",
        "",
        f"Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC by "
        "`database/scripts/build_database.py`.",
        "",
        "## Row counts",
        "",
        "| table | rows |",
        "|---|---:|",
    ]
    for key, table in [
        ("airlines", "airlines"), ("airports", "airports"),
        ("aircraft_models", "aircraft_models"), ("aircraft", "aircraft"),
        ("flights", "flights"), ("assignments", "flight_assignments"),
        ("hubs", "airline_hubs"), ("stats", "airline_stats"),
    ]:
        lines.append(f"| {table} | {counts[key]:,} |")
    lines += [
        "",
        "## Data conditions handled",
        "",
        f"- {counts['departure_rolled']:,} flights depart outside the 0-86399s day and were "
        "split into a time of day plus a signed day offset (the raw value is "
        "`departure_day_offset * 86400 + departure_daily_seconds`).",
        f"- {counts['ratio_off']:,} aircraft have cabin ratios that do not sum to 1.0; "
        "they are loaded as exported and flagged by `v_aircraft_ratio_anomalies`.",
        f"- {counts['ratio_clamped']:,} individual cabin ratios carried float noise just "
        "outside [0,1] (worst: -1.37e-17) and were snapped to the boundary.",
        "",
    ]
    for category in sorted(notes):
        lines.append(f"### {category}")
        lines.append("")
        for m in notes[category][:40]:
            lines.append(f"- {m}")
        if len(notes[category]) > 40:
            lines.append(f"- ... and {len(notes[category]) - 40} more")
        lines.append("")
    open(REPORT, "w", encoding="utf-8").write("\n".join(lines))


if __name__ == "__main__":
    sys.exit(main())
