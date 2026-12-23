#!/usr/bin/env python3
"""Parse the 'Edu Gym' sheet from progreso_gym.xlsx into structured workout sessions."""

import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}

# Explicit date typo fixes verified from surrounding chronological entries
DATE_FIXES = {
    ("G", 168): "2025-02-05",  # Written as 5/1/2025 between 4/2/2025 (A168) and 7/2/2025 (M168)
    ("G", 462): "2026-06-24",  # Written as 24/7/2026 between 22/6/2026 (A462) and 29/6/2026 (A482)
}

# Non-exercise text notes that appear in exercise columns
SKIP_EXERCISE_MARKERS = {
    "torso",
    "brazos",
    "piernas",
    "nuevo plan",
    "(martillo, no llegué)",
    "(meté dp acá)",
}

# Exercise name canonicalization map (lowercased/normalized -> canonical display name)
EXERCISE_MAP = {
    "tirón abierto": "Tirón abierto",
    "tiron abierto": "Tirón abierto",
    "tirón alto": "Tirón alto",
    "tiron alto": "Tirón alto",
    "remo en t": "Remo en T",
    "remo t": "Remo en T",
    "t": "Remo en T",
    "remo en t (el de arriba)": "Remo en T",
    "reno cerrado": "Remo cerrado",
    "side lat": "Side lat",
    "sife lat": "Side lat",
    "side lat un brazo": "Side lat",
    "side row": "Side row",
    "martillo": "Martillo",
    "mattillo": "Martillo",
    "matyillo": "Martillo",
    "maetillo": "Martillo",
    "bicep martillo": "Martillo",
    "biceps martillo": "Martillo",
    "martillo inclinado": "Martillo inclinado",
    "bayesian curl": "Bayesian curl",
    "bayesian vurl": "Bayesian curl",
    "bayesian": "Bayesian curl",
    "bicep polea": "Bayesian curl",
    "biceps polea": "Bayesian curl",
    "bicel polea": "Bayesian curl",
    "bucep polea": "Bayesian curl",
    "bicep polea una mano": "Bayesian curl",
    "bícep polea una mano": "Bayesian curl",
    "bicep barra w banco": "Bícep barra W banco",
    "biceps": "Bícep",
    "curl": "Curl",
    "vuelos": "Vuelos polea",
    "vuelo": "Vuelos polea",
    "vuelos polea": "Vuelos polea",
    "vuelo en polea": "Vuelos polea",
    "vuelo en polea una mano": "Vuelos polea",
    "vuelos polea una mano": "Vuelos polea",
    "vuelos alto": "Vuelos alto",
    "vuelo alto": "Vuelos alto",
    "vuelos laterales mancuerna": "Vuelos laterales mancuerna",
    "vuelos laterales manc": "Vuelos laterales mancuerna",
    "vuelos frontales": "Vuelos frontales",
    "rear delt": "Rear delt",
    "katana": "Katana",
    "jm": "JM press",
    "jm press en smith": "JM press",
    "tricep polea arriba": "Trícep polea arriba",
    "tricep soga": "Trícep soga",
    "dp": "DP",
    "fondos": "Fondos",
    "press inclinado smith": "Press inclinado smith",
    "press inc": "Press inclinado",
    "press inc mancuerna": "Press inclinado mancuerna",
    "press plano": "Press plano",
    "apertura": "Apertura",
    "opening": "Apertura",
    "apertura recto manc": "Apertura",
    "apertura banco inc": "Apertura banco inclinado",
    "apertura inc maquina": "Apertura máquina inclinado",
    "leg raise": "Leg raise",
    "abs": "Abs",
    "abs barra": "Abs barra",
    "abdominales arrodillado (autopete)": "Abdominales arrodillado",
    "miaus": "Miaus",
    "prensa": "Prensa",
    "prensa horizontal": "Prensa horizontal",
    "sentadilla": "Sentadilla",
    "pendular": "Sentadilla pendular",
    "sentadilla pendular": "Sentadilla pendular",
    "silla de cuadriceps": "Silla de cuádriceps",
    "silla de cuadricep": "Silla de cuádriceps",
    "quad": "Silla de cuádriceps",
    "quad silla": "Silla de cuádriceps",
    "cuadricep": "Silla de cuádriceps",
    "cuadriceps": "Silla de cuádriceps",
    "silla de izquio": "Silla de isquios",
    "silla de izquios": "Silla de isquios",
    "izquio": "Silla de isquios",
    "izquio sentado": "Silla de isquios",
    "buenos dias": "Buenos días",
    "gemelos": "Gemelos",
    "gemelas": "Gemelos",
    "gemelacos": "Gemelos",
    "gmlacos": "Gemelos",
    "gemeloides": "Gemelos",
    "gemelos sentado": "Gemelos sentado",
    "abductores": "Abductores",
    "patada lateral": "Patada lateral",
    "antebrazo": "Antebrazo",
    "antebraxo": "Antebrazo",
    "antebrazo una mano": "Antebrazo",
    "brazoante": "Antebrazo",
}

BODYWEIGHT_EXERCISES = {"Fondos", "Leg raise", "Abs", "Abs barra"}


def serial_to_date(val):
    try:
        n = float(val)
        if 40000 < n < 50000:
            return datetime(1899, 12, 30) + timedelta(days=n)
    except (ValueError, TypeError):
        pass
    return None


def parse_num(s):
    if s is None:
        return None
    s = str(s).strip().replace(",", ".")
    s = re.sub(r"\s*kg$", "", s, flags=re.I).strip()
    if s.lower() in ("nada", "sin peso", "no", "pinga", "0", "0.0"):
        return 0.0 if s in ("0", "0.0", "nada", "sin peso") else None
    try:
        n = float(s)
        return int(n) if n.is_integer() else round(n, 2)
    except ValueError:
        return None


def round_half(val):
    r = round(val * 2) / 2
    return int(r) if r.is_integer() else r


def canonicalize_exercise(raw_name):
    cleaned = raw_name.strip()
    low = cleaned.lower()
    extra_note = None
    if low == "remo en t (el de arriba)":
        extra_note = "el de arriba"
    elif low == "side lat un brazo":
        extra_note = "un brazo"
    elif low == "apertura recto manc":
        extra_note = "recto mancuerna"
    elif low == "antebrazo una mano":
        extra_note = "una mano"
    elif low == "izquio sentado":
        extra_note = "sentado"
    elif low == "abdominales arrodillado (autopete)":
        extra_note = "autopete"
    name = EXERCISE_MAP.get(low, cleaned[0].upper() + cleaned[1:])
    return name, extra_note


def parse_single_rep_token(tok):
    """Parse a rep token that may contain arrows (unilateral), decimals, or prose."""
    t = str(tok).strip()
    if not t:
        return None, None

    # Check if Excel date serial (e.g. 46146 -> 4/5)
    dt = serial_to_date(t)
    if dt:
        a, b = dt.day, dt.month
        return round_half((a + b) / 2), f"{a}/{b}"

    low = t.lower()
    if low == "inf":
        return None, "inf (entrada en calor)"
    if low in ("??", "?"):
        return None, "??"
    if low == "same":
        return "SAME", None

    # "3 y media", "2 y media"
    m = re.fullmatch(r"(\d+)\s+y\s+media", low)
    if m:
        return float(m.group(1)) + 0.5, None

    # "12 - eps", "5 - eps"
    m = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*-\s*eps", low)
    if m:
        return parse_num(m.group(1)), f"{t}"

    # "7der 8 izq"
    m = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*der\s+(\d+(?:[.,]\d+)?)\s*izq", low)
    if m:
        a, b = float(m.group(1).replace(",", ".")), float(m.group(2).replace(",", "."))
        return round_half((a + b) / 2), t

    # "8 o 10", "6 o 7"
    m = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s+o\s+(\d+(?:[.,]\d+)?)", low)
    if m:
        a, b = float(m.group(1).replace(",", ".")), float(m.group(2).replace(",", "."))
        return round_half((a + b) / 2), t

    # "12 + partials"
    m = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*\+\s*partials?", low)
    if m:
        return parse_num(m.group(1)), "partials"

    # "4+4+3..." (3-position calf sets)
    m = re.fullmatch(r"(\d+)\+(\d+)\+(\d+)\.{0,3}", low)
    if m:
        total = int(m.group(1)) + int(m.group(2)) + int(m.group(3))
        return total, t

    # Arrow unilateral notation: "7->8", "6<-7", "9,5->8-5", "5,5 <- 7", "5 -> 4,5"
    m = re.fullmatch(r"(\d+(?:[.,-]\d+)?)\s*(?:->|<-)\s*(\d+(?:[.,-]\d+)?)", low)
    if m:
        a = float(m.group(1).replace(",", ".").replace("-", "."))
        b = float(m.group(2).replace(",", ".").replace("-", "."))
        return round_half((a + b) / 2), t

    n = parse_num(t)
    if n is not None:
        return n, None

    return None, t


def parse_set_row(rep_raw, wt_raw, prev_weight, prev_reps, allow_rep_inherit=False):
    """Returns (list_of_sets, new_prev_weight, list_of_notes)."""
    notes = []
    wt_str = str(wt_raw).strip() if wt_raw is not None else ""
    rep_str = str(rep_raw).strip() if rep_raw is not None else ""

    # Weight text that is actually a note (e.g. "con los cosos", "no", "pinga", "sin peso")
    if wt_str.lower() in ("con los cosos", "sin peso"):
        notes.append(wt_str)
        wt_str = ""
    elif wt_str.lower() in ("no", "pinga"):
        wt_str = ""

    # Handle blank rep with weight (only early abductores R15-R16)
    if not rep_str and wt_str:
        w = parse_num(wt_str)
        if allow_rep_inherit and prev_reps is not None:
            return [{"reps": prev_reps, "weight": w}], w, notes
        return [], w if w is not None else prev_weight, notes

    if not rep_str:
        return [], prev_weight, notes

    # Complex unilateral+drop expressions
    # e.g. I64: rep='6 -> 3+6', wt='10 -> 15 y 10'
    if rep_str == "6 -> 3+6" and "15" in wt_str:
        return [{"reps": 6, "weight": 10}, {"reps": 3, "weight": 15}, {"reps": 6, "weight": 10}], 10, [f"izq/der: {rep_str} ({wt_str})"]

    # e.g. I341: rep='2+1 <- 3', wt='20-15 <- 20'
    if rep_str == "2+1 <- 3":
        return [{"reps": 2.5, "weight": 20}, {"reps": 1, "weight": 15}], 15, [f"{rep_str} ({wt_str})"]

    # e.g. I429: rep='(2 -> 3) + 1', wt='15 + 13'
    if rep_str == "(2 -> 3) + 1":
        return [{"reps": 2.5, "weight": 15}, {"reps": 1, "weight": 13}], 13, [f"{rep_str} ({wt_str})"]

    # e.g. I446: rep='5 <- (2+2)', wt='10 <- (15+10)'
    if rep_str == "5 <- (2+2)":
        return [{"reps": 2, "weight": 15}, {"reps": 3.5, "weight": 10}], 10, [f"{rep_str} ({wt_str})"]

    # Drop set with arrow in both reps and weights: e.g. "2 -> 2" with "15 -> 10", "2->5" with "5->2.5"
    m_rep_arr = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*->\s*(\d+(?:[.,]\d+)?)", rep_str)
    m_wt_arr = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*->\s*(\d+(?:[.,]\d+)?)", wt_str)
    if m_rep_arr and m_wt_arr:
        r1, r2 = parse_num(m_rep_arr.group(1)), parse_num(m_rep_arr.group(2))
        w1, w2 = parse_num(m_wt_arr.group(1)), parse_num(m_wt_arr.group(2))
        return [{"reps": r1, "weight": w1}, {"reps": r2, "weight": w2}], w2, [f"drop: {rep_str} ({wt_str})"]

    # Drop set with "+" or " y " in reps (e.g. "7+5" with "7,5 y 5", "2 y 2" with "65 y 60", "2+1" with "5 y nada", "1+2" with "15 + 12,5")
    m_drop_rep = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*(?:\+|y)\s*(\d+(?:[.,]\d+)?)", rep_str, flags=re.I)
    if m_drop_rep:
        r1, r2 = parse_num(m_drop_rep.group(1)), parse_num(m_drop_rep.group(2))
        m_drop_wt = re.fullmatch(r"(\d+(?:[.,]\d+)?|nada)\s*(?:\+|y)\s*(\d+(?:[.,]\d+)?|nada)", wt_str, flags=re.I)
        if m_drop_wt:
            w1 = parse_num(m_drop_wt.group(1))
            w2 = parse_num(m_drop_wt.group(2))
            return [{"reps": r1, "weight": w1}, {"reps": r2, "weight": w2}], w2, [f"drop: {rep_str} ({wt_str})"]
        # Same weight split (e.g. O11 "5+7" calambre, I440 "2 + 3" entrada en calor, C68 "5+5" after 15 y 10)
        w = parse_num(wt_str) if wt_str else prev_weight
        return [{"reps": r1, "weight": w}, {"reps": r2, "weight": w}], w, [f"{rep_str}"]

    # Normal single set (possibly arrow unilateral, Excel-date, decimal, etc.)
    w = parse_num(wt_str) if wt_str else prev_weight
    r, r_note = parse_single_rep_token(rep_str)
    if r == "SAME":
        r = prev_reps
        r_note = "partials"
    if r_note:
        notes.append(r_note)
    if r is None and not notes:
        return [], w, notes
    return [{"reps": r, "weight": w}], w, notes


def infer_session_tag(exercises, row_num, track_idx):
    names = " ".join(e["name"].lower() for e in exercises)
    if any(k in names for k in ("prensa", "sentadilla", "cuádriceps", "isquios", "gemelos", "abductores")):
        if not any(k in names for k in ("tirón", "press inclinado", "katana")):
            return "piernas"
    if row_num < 79:
        return ["pull", "push", "piernas"][track_idx]
    if any(k in names for k in ("katana", "jm press", "dp", "bayesian", "martillo")) and not any(
        k in names for k in ("tirón", "remo en t", "press inclinado")
    ):
        return "brazos"
    if any(k in names for k in ("tirón", "remo en t", "press inclinado", "fondos", "apertura")):
        return "torso"
    return ["torso", "brazos", "piernas"][track_idx]


def parse_edu_gym(xlsx_path):
    with zipfile.ZipFile(xlsx_path) as z:
        ss = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", NS):
                ss.append("".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")))
        sroot = ET.fromstring(z.read("xl/worksheets/sheet6.xml"))
        grid = defaultdict(dict)
        for row in sroot.findall(".//m:sheetData/m:row", NS):
            rnum = int(row.attrib["r"])
            for c in row.findall("m:c", NS):
                ref = c.attrib["r"]
                col = "".join(ch for ch in ref if ch.isalpha())
                t = c.attrib.get("t")
                v = c.find("m:v", NS)
                val = v.text if v is not None else ""
                if t == "s" and val != "":
                    val = ss[int(val)]
                if val != "":
                    grid[rnum][col] = val

    # Fix known shifted cell J465 -> J464 (weight for I464 '1+2')
    if "J" in grid[465] and "I" not in grid[465] and "I" in grid[464] and "J" not in grid[464]:
        grid[464]["J"] = grid[465].pop("J")

    # Attach F11 ('friccionosa') to E11 observation
    if "F" in grid[11]:
        grid[11]["E"] = (grid[11].get("E", "") + " · " + grid[11].pop("F")).strip(" ·")

    tracks = [
        ("A", "B", "C", "D", "E"),
        ("G", "H", "I", "J", "K"),
        ("M", "N", "O", "P", "Q"),
    ]

    max_r = max(grid.keys())
    sessions = []

    for track_idx, (c_d, c_e, c_r, c_w, c_o) in enumerate(tracks):
        curr_session = None
        curr_ex = None
        prev_wt = None
        prev_rep = None

        def flush_ex():
            nonlocal curr_ex
            if curr_ex and curr_ex["sets"]:
                # Deduplicate notes
                uniq_notes = []
                for n in curr_ex["notes"]:
                    if n and n not in uniq_notes:
                        uniq_notes.append(n)
                curr_session["exercises"].append(
                    {
                        "name": curr_ex["name"],
                        "rawName": curr_ex["rawName"],
                        "sets": curr_ex["sets"],
                        "note": " · ".join(uniq_notes) if uniq_notes else None,
                    }
                )
            curr_ex = None

        def flush_session():
            nonlocal curr_session
            flush_ex()
            if curr_session and curr_session["exercises"]:
                curr_session["tag"] = infer_session_tag(
                    curr_session["exercises"], curr_session["startRow"], track_idx
                )
                sessions.append(curr_session)
            curr_session = None

        for r in range(2, max_r + 1):
            row = grid.get(r, {})
            d_raw = row.get(c_d)
            e_raw = row.get(c_e)
            r_raw = row.get(c_r)
            w_raw = row.get(c_w)
            o_raw = row.get(c_o)

            # Check new dated session
            if d_raw is not None:
                dt = serial_to_date(d_raw)
                if dt:
                    flush_session()
                    iso = DATE_FIXES.get((c_d, r), dt.strftime("%Y-%m-%d"))
                    curr_session = {
                        "id": f"edu-{iso}-t{track_idx + 1}-r{r}",
                        "date": iso,
                        "time": "",
                        "gym": "",
                        "tag": "",
                        "source": "sheets-edu",
                        "startRow": r,
                        "exercises": [],
                    }
                    prev_wt = None
                    prev_rep = None

            if curr_session is None:
                continue

            # Check new exercise row
            if e_raw is not None:
                low_e = e_raw.strip().lower()
                if low_e in SKIP_EXERCISE_MARKERS:
                    continue
                flush_ex()
                canon_name, extra_note = canonicalize_exercise(e_raw)
                curr_ex = {
                    "name": canon_name,
                    "rawName": e_raw.strip(),
                    "sets": [],
                    "notes": [extra_note] if extra_note else [],
                }
                prev_wt = None
                prev_rep = None

            if curr_ex is None:
                continue

            # Carry observation notes (skip literal '^' repeat marker or 'kg' unit header)
            if o_raw is not None:
                obs_clean = str(o_raw).strip()
                if obs_clean == "^":
                    pass
                elif obs_clean.lower() == "kg":
                    curr_ex["notes"].append("en kg")
                elif obs_clean:
                    curr_ex["notes"].append(obs_clean)

            # Allow blank-rep inheritance ONLY on early rows (specifically R15-16 abductores, as confirmed by user)
            allow_rep_inherit = r <= 20
            parsed_sets, new_wt, set_notes = parse_set_row(
                r_raw, w_raw, prev_wt, prev_rep, allow_rep_inherit=allow_rep_inherit
            )
            if set_notes:
                curr_ex["notes"].extend(set_notes)
            if parsed_sets:
                curr_ex["sets"].extend(parsed_sets)
                last_r = parsed_sets[-1]["reps"]
                if last_r is not None:
                    prev_rep = last_r
            prev_wt = new_wt

        flush_session()

    # Merge any duplicate exercises done as superset back-to-back? Keep order, just clean startRow
    sessions.sort(key=lambda s: (s["date"], s["startRow"]))
    for s in sessions:
        del s["startRow"]
    return sessions


if __name__ == "__main__":
    xlsx = sys.argv[1]
    out_file = sys.argv[2]
    sessions = parse_edu_gym(xlsx)
    Path(out_file).parent.mkdir(parents=True, exist_ok=True)
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(sessions, f, ensure_ascii=False, indent=2)
        f.write("\n")

    total_ex = sum(len(s["exercises"]) for s in sessions)
    total_sets = sum(len(ex["sets"]) for s in sessions for ex in s["exercises"])
    unique_ex = sorted({ex["name"] for s in sessions for ex in s["exercises"]})
    dates = [s["date"] for s in sessions]
    print(f"Exported {len(sessions)} sessions ({dates[0]} -> {dates[-1]}), {total_ex} exercises, {total_sets} sets, {len(unique_ex)} unique exercises")
    print("Unique exercises:", ", ".join(unique_ex))
