#!/usr/bin/env python3
"""
Parsea data/wpp_gym_clean.json en un dataset estructurado (data/workouts.json)
listo para ser consumido por la app web de progreso del gym.

Cada sesión tiene:
  - id: identificador estable (ej. "wpp-2026-12-14-2113")
  - date: "YYYY-MM-DD"
  - time: "HH:MM"
  - gym: sede detectada o "" (ej. "el club", "gym powderwood", "BYO", etc.)
  - tag: etiqueta opcional de rutina (ej. "plan 3/26 - día 6", "día 5 torso")
  - source: "whatsapp"
  - raw: texto original del mensaje
  - exercises: lista de ejercicios parseados con:
      - name: nombre canónico normalizado
      - rawName: nombre original tal como se escribió
      - sets: lista de { reps: int|null, weight: float|null, note?: str }
      - note: nota adicional (ej. "(L)", "(P)", "subile", "3' isométrico")
"""

import json
import re
import unicodedata
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


VENUE_MAP = {
    "el club": "el club",
    "gym powderwood": "gym powderwood",
    "forzza gym": "forzza gym",
    "forzza": "forzza gym",
    "costa esmeralda": "costa esmeralda",
    "manantial": "manantial",
    "k2": "K2",
    "byo": "BYO",
    "caro": "caro",
}

TAG_LINE_RE = re.compile(
    r"^(?:d[ií]a\s+\d+.*|plan\s+\d+/\d+.*)$",
    re.IGNORECASE,
)

# Normalización canónica de ejercicios (conservando variantes con distinta mecánica/máquina)
EXACT_CANONICAL: Dict[str, str] = {
    # Pecho
    "press banca": "Press banca",
    "press banca cerrado": "Press banca cerrado",
    "press banca maquina": "Press banca máquina",
    "press inc manc": "Press inclinado mancuernas",
    "press inclinado manc": "Press inclinado mancuernas",
    "press inclinado mancuernas": "Press inclinado mancuernas",
    "press inc barra": "Press inclinado barra",
    "press inclinado barra": "Press inclinado barra",
    "press inclinado": "Press inclinado",
    "press inclinado smith": "Press inclinado smith",
    "press inclinado maquina": "Press inclinado máquina",
    "press pecho maquina pecho inferior": "Press pecho inferior máquina",
    "pecho inferior": "Press pecho inferior máquina",
    "press pecho polea": "Press pecho polea",
    "pec deck": "Pec deck",
    "peck deck": "Pec deck",
    "pec dec": "Pec deck",
    "mariposa": "Pec deck",
    "pec deck elon": "Pec deck elongado",
    "pec deck uni d": "Pec deck unilateral",
    "cruces polea pecho inf": "Cruces polea pecho inf",
    "cruces polea pecho inferior": "Cruces polea pecho inf",
    "pecho inf polea": "Cruces polea pecho inf",
    "cruces polea": "Cruces polea",
    "aperturas inclinado mancuernas": "Aperturas inclinado manc",
    "apertura inclinado mancuernas": "Aperturas inclinado manc",
    "apertura inclinado mancuerna": "Aperturas inclinado manc",
    "hammer": "Hammer",
    "hammer inc": "Hammer inclinado",
    # Espalda
    "tiron": "Tirón",
    "tiron abierto": "Tirón abierto",
    "tiron unilateral": "Tirón unilateral",
    "tiron uni": "Tirón unilateral",
    "tiron unilateral polea": "Tirón unilateral",
    "tiron uni codos cerrados": "Tirón uni cerrado",
    "tiron uni cerrado": "Tirón uni cerrado",
    "tiron uni codos abiertos": "Tirón uni abierto",
    "tiron abierto uni cable": "Tirón uni abierto",
    "tiron circular": "Tirón circular",
    "tiron circular uni": "Tirón circular uni",
    "maquina dorsales amplio": "Máquina dorsales amplio",
    "remo": "Remo",
    "remo maquina": "Remo máquina",
    "remo maquina abierto": "Remo máquina abierto",
    "remo abierto maquina": "Remo máquina abierto",
    "remo abierto soporte": "Remo abierto soporte",
    "remo abierto soporte circular": "Remo soporte circular",
    "remo soporte circular": "Remo soporte circular",
    "remo t": "Remo T",
    "remo t abierto": "Remo T abierto",
    "remo guiado": "Remo guiado",
    "serrucho": "Serrucho",
    "pullover": "Pullover",
    "pullover polea": "Pullover",
    "trapecio remo t": "Trapecio remo T",
    "trapecio banda": "Trapecio banda",
    # Hombros
    "vuelos manc": "Vuelos laterales mancuernas",
    "vuelos mancuernas": "Vuelos laterales mancuernas",
    "vuelos mancuerna": "Vuelos laterales mancuernas",
    "vuelos laterales manc": "Vuelos laterales mancuernas",
    "vuelos laterales mancuernas": "Vuelos laterales mancuernas",
    "vuelos laterales mancuerna": "Vuelos laterales mancuernas",
    "vuelos lat mancuernas": "Vuelos laterales mancuernas",
    "vuelos laterales": "Vuelos laterales mancuernas",
    "vuelos": "Vuelos laterales mancuernas",
    "vuelos polea": "Vuelos laterales polea",
    "vuelos laterales polea": "Vuelos laterales polea",
    "polea": "Vuelos laterales polea",
    "vuelos laterales polea alta": "Vuelos polea alta",
    "vuelos polea alta": "Vuelos polea alta",
    "vuelos laterales polea baja": "Vuelos polea baja",
    "vuelos laterales polea elon": "Vuelos polea elongado",
    "vuelos laterales elon polea": "Vuelos polea elongado",
    "dp": "Deltoides posterior polea",
    "dp polea": "Deltoides posterior polea",
    "dp polea unilateral": "Deltoides posterior polea",
    "dp maquina": "Deltoides posterior máquina",
    "face pull": "Face pull",
    "press militar mancuernas": "Press militar mancuernas",
    "press militar maquina": "Press militar máquina",
    "press militar smith": "Press militar smith",
    "hombro manc": "Press militar mancuernas",
    "manguitos rotadores": "Manguitos rotadores",
    "mr": "Manguitos rotadores",
    "banda verde doble manguitos rotadores": "Manguitos rotadores",
    "banda verde doble mr": "Manguitos rotadores",
    "rotacion int mr polea": "Rotación int MR polea",
    "mr rotacion int polea": "Rotación int MR polea",
    "movilidad hombros": "Movilidad hombros",
    "letras tyw nados": "Letras TYW nados",
    # Bíceps y antebrazo
    "biceps elon uni polea": "Bíceps elongado uni polea",
    "biceps uni elon polea": "Bíceps elongado uni polea",
    "biceps elongado unilateral polea": "Bíceps elongado uni polea",
    "biceps elongado polea uni": "Bíceps elongado uni polea",
    "biceps elon polea uni": "Bíceps elongado uni polea",
    "biceps elon polea": "Bíceps elongado uni polea",
    "biceps elongado polea": "Bíceps elongado uni polea",
    "biceps uni elon": "Bíceps elongado uni polea",
    "biceps uno elon polea": "Bíceps elongado uni polea",
    "biceps elongado unilateral poleal": "Bíceps elongado uni polea",
    "biceps elongado unilateral polea l": "Bíceps elongado uni polea",
    "biceps uni polea": "Bíceps uni polea",
    "biceps scott": "Bíceps Scott",
    "biceps scott manc": "Bíceps Scott mancuernas",
    "biceps inclinado": "Bíceps inclinado",
    "biceps manc": "Bíceps mancuernas",
    "biceps": "Bíceps mancuernas",
    "biceps barra": "Bíceps barra",
    "biceps manc martillo": "Bíceps martillo mancuernas",
    "biceps martillo polea": "Bíceps martillo polea",
    "biceps neutro polea": "Bíceps neutro polea",
    "biceps neutro": "Bíceps neutro polea",
    "biceps contraido polea": "Bíceps contraído polea",
    "biceps jeff": "Bíceps Jeff",
    "antebrazo": "Antebrazo polea",
    "antebrazo polea": "Antebrazo polea",
    # Tríceps
    "triceps katana": "Tríceps katana",
    "triceps katana polea": "Tríceps katana",
    "katana": "Tríceps katana",
    "triceps trasnuca polea": "Tríceps trasnuca polea",
    "triceps tras nuca polea": "Tríceps trasnuca polea",
    "triceps trasnuca": "Tríceps trasnuca polea",
    "triceps tras nuca": "Tríceps trasnuca polea",
    "triceps contraido polea": "Tríceps contraído polea",
    "triceps contraido": "Tríceps contraído polea",
    "triceps tras espalda": "Tríceps tras espalda",
    "triceps polea barra": "Tríceps polea barra",
    "triceps barra polea": "Tríceps polea barra",
    "triceps polea con barra": "Tríceps polea barra",
    "triceps bares polea": "Tríceps polea barra",
    "triceps barra polea neutro": "Tríceps polea barra neutro",
    "triceps neutro barra": "Tríceps polea barra neutro",
    "triceps neutro polea barra": "Tríceps polea barra neutro",
    "triceps pressdown": "Tríceps polea barra",
    "triceps pushdown polea": "Tríceps polea barra",
    "triceps uni polea": "Tríceps uni polea",
    "jm press": "JM press",
    "jm press libre": "JM press libre",
    # Piernas
    "prensa": "Prensa",
    "prensa 45": "Prensa 45",
    "prensa h": "Prensa horizontal",
    "pendular": "Sentadilla pendular",
    "pendular tope": "Sentadilla pendular",
    "sentadilla hack": "Sentadilla hack",
    "hack squat": "Sentadilla hack",
    "sentadilla smith": "Sentadilla smith",
    "sentadilla polea": "Sentadilla polea",
    "extension quads": "Extensión quads",
    "extensiones quads": "Extensión quads",
    "extension cuads": "Extensión quads",
    "sillon quads": "Extensión quads",
    "extension quads uni": "Extensión quads uni",
    "ext quads unilateral": "Extensión quads uni",
    "sillon quads uni": "Extensión quads uni",
    "extension quads izq": "Extensión quads uni",
    "extension quads der": "Extensión quads uni",
    "excentrica extension quads": "Extensión quads excéntrica",
    "isometricos quads": "Isométricos quads",
    "isometricos": "Isométricos quads",
    "sillon izquios": "Sillón isquios",
    "sillon izquios uni": "Sillón isquios uni",
    "sillon izquio uni": "Sillón isquios uni",
    "unilateral sillon izquios": "Sillón isquios uni",
    "camilla izquios": "Camilla isquios",
    "peso muerto": "Peso muerto",
    "peso muerto smith": "Peso muerto smith",
    "peso muerto polea": "Peso muerto polea",
    "peso muerto en remo": "Peso muerto en remo",
    "buen dia multipower": "Buen día smith",
    "buen dia smith": "Buen día smith",
    "buen dia polea": "Buen día polea",
    "buenos dias polea": "Buen día polea",
    "hip thrust": "Hip thrust",
    "hip thrust maquina": "Hip thrust máquina",
    "hip thrust izquios": "Hip thrust isquios",
    "gluteos polea": "Glúteos polea",
    "patada gluteos": "Glúteos polea",
    "aductores": "Aductores",
    "abductores": "Abductores",
    "gemelos prensa": "Gemelos prensa",
    "gemelos prensa dorada": "Gemelos prensa",
    "gemelos parado": "Gemelos parado",
    "gemelos": "Gemelos",
    "gemelos sentado": "Gemelos sentado",
    "geme los sentado": "Gemelos sentado",
    "soleo sentado": "Gemelos sentado",
    "gemelos polea": "Gemelos polea",
    "tibial": "Tibial",
    "cuello": "Cuello",
}


def strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(c for c in nfkd if not unicodedata.combining(c))


def normalize_exercise_name(raw_name: str) -> Tuple[str, Optional[str]]:
    """Devuelve (nombre_canonico, nota_extraida_del_nombre)."""
    notes: List[str] = []
    name = raw_name.strip()

    # Extraer anotaciones entre paréntesis como (L), (P), (polea sola), (pasada), (MR)
    def _pop_paren(m: re.Match) -> str:
        inner = m.group(1).strip()
        if inner.upper() in ("L", "P", "MR"):
            notes.append(f"({inner.upper()})")
        else:
            notes.append(inner)
        return " "

    name = re.sub(r"\(([^)]+)\)", _pop_paren, name)
    name = re.sub(r"\s+", " ", name).strip()

    key = strip_accents(name).lower()
    key = re.sub(r"\s+", " ", key).strip()

    # Preservar notas específicas útiles
    if key == "pendular tope":
        notes.append("tope")
    elif key == "extension quads izq":
        notes.append("izq")
    elif key == "extension quads der":
        notes.append("der")
    elif key == "gemelos prensa dorada":
        notes.append("prensa dorada")
    elif key in ("banda verde doble manguitos rotadores", "banda verde doble mr"):
        notes.append("banda verde doble")

    canonical = EXACT_CANONICAL.get(key)
    if not canonical:
        canonical = name[0].upper() + name[1:] if name else raw_name

    note_str = ", ".join(notes) if notes else None
    return canonical, note_str


def to_num(val: str) -> float:
    num = float(val.replace(",", "."))
    return int(num) if num.is_integer() else num


def parse_set_expression(expr: str) -> Tuple[List[Dict[str, Any]], List[str]]:
    """
    Parsea expresiones de series + peso de tus anotaciones:
      - "(15+15+13)x7,5" -> 3 sets
      - "5x100 + (8+8)x80" -> 3 sets
      - "(3+3)x(3+2)" -> dropset (3 reps @ 3 + 3 reps @ 2)
      - "[(3+5)x(15+10)]x2" -> 2 dropsets repetidos
      - "(10+10+10subile)x180" -> 3 sets + nota "subile"
      - "(3’x5x16)x5" -> 5 sets de 5 reps @ 16 + nota "isométrico 3'"
      - "14²×60" -> 1 set de 14 reps @ 60 + nota "con 2 parciales/rest"
    """
    sets: List[Dict[str, Any]] = []
    notes: List[str] = []

    s = expr.strip()
    # Normalizar pequeños typos conocidos antes de tokenizar
    s = s.replace("×", "x").replace("X", "x").replace("*", "x")
    # Typo: "7x75 9+70" -> "7x75 + 9x70"
    s = re.sub(r"(\d)\s+(\d+)\+(\d+)(?!\s*\))", r"\1 + \2x\3", s)
    # Typo: "(11+9)+4" -> "(11+9)x4"
    s = re.sub(r"\)\s*\+\s*(\d+(?:[.,]\d+)?)(?!\s*[x(])", r")x\1", s)
    # Typo: "15x12,5 + 8+7x15" -> "15x12,5 + (8+7)x15"
    s = re.sub(r"\+\s*(\d+\s*\+\s*\d+)\s*x\s*(\d+(?:[.,]\d+)?)", r"+ (\1)x\2", s)
    # Typo: "4x80 (7+5)x75" -> "4x80 + (7+5)x75"
    s = re.sub(r"(\d)\s+(\(\d)", r"\1 + \2", s)

    # 1) Isométrico tipo (3’x5x16)x5 o (5’x5x40)x4
    iso_m = re.fullmatch(
        r"\(\s*(\d+)\s*['’]\s*x\s*(\d+)\s*x\s*(\d+(?:[.,]\d+)?)\s*\)\s*x\s*(\d+)",
        s,
    )
    if iso_m:
        hold_t, reps, weight, n_sets = iso_m.groups()
        w_val = to_num(weight)
        for _ in range(int(n_sets)):
            sets.append({"reps": int(reps), "weight": w_val})
        notes.append(f"isométrico {hold_t}'")
        return sets, notes

    # Separar bloques unidos por '+' fuera de paréntesis/corchetes
    blocks: List[str] = []
    depth = 0
    buf: List[str] = []
    for ch in s:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth = max(0, depth - 1)
        if ch == "+" and depth == 0:
            part = "".join(buf).strip()
            if part:
                blocks.append(part)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        blocks.append(tail)

    for block in blocks:
        # Bloque repetido entre corchetes: [(3+5)x(15+10)]x2
        repeat = 1
        bracket_m = re.fullmatch(r"\[\s*(.+?)\s*\]\s*x\s*(\d+)", block)
        if bracket_m:
            block = bracket_m.group(1).strip()
            repeat = int(bracket_m.group(2))

        for _ in range(repeat):
            # Caso A: dropset (r1+r2)x(w1+w2)
            drop_m = re.fullmatch(
                r"\(\s*([^)]+)\s*\)\s*x\s*\(\s*([^)]+)\s*\)",
                block,
            )
            if drop_m:
                r_parts = [p.strip() for p in drop_m.group(1).split("+") if p.strip()]
                w_parts = [p.strip() for p in drop_m.group(2).split("+") if p.strip()]
                if len(r_parts) == len(w_parts):
                    for rp, wp in zip(r_parts, w_parts):
                        rm = re.match(r"(\d+)", rp)
                        wm = re.match(r"(\d+(?:[.,]\d+)?)", wp)
                        if rm and wm:
                            sets.append({"reps": int(rm.group(1)), "weight": to_num(wm.group(1)), "dropset": True})
                    continue

            # Caso B: serie agrupada (r1+r2+r3)xW (acepta texto pegado como "10subile")
            grp_m = re.fullmatch(
                r"\(\s*([^)]+)\s*\)\s*x\s*(\d+(?:[.,]\d+)?)",
                block,
            )
            if grp_m:
                w_val = to_num(grp_m.group(2))
                for tok in grp_m.group(1).split("+"):
                    tok = tok.strip()
                    tm = re.match(r"(\d+)\s*([a-zA-ZáéíóúñÑ]+)?", tok)
                    if tm:
                        sets.append({"reps": int(tm.group(1)), "weight": w_val})
                        if tm.group(2):
                            notes.append(tm.group(2))
                continue

            # Caso C: serie simple RxW (acepta superíndice 14²x60)
            sim_m = re.fullmatch(
                r"(\d+)([²³])?\s*x\s*(\d+(?:[.,]\d+)?)",
                block,
            )
            if sim_m:
                reps = int(sim_m.group(1))
                sup = sim_m.group(2)
                w_val = to_num(sim_m.group(3))
                entry: Dict[str, Any] = {"reps": reps, "weight": w_val}
                if sup:
                    notes.append(f"superíndice {reps}{sup}")
                sets.append(entry)
                continue

    return sets, notes


# Regex para separar la parte de series al principio o al final de una línea
SETS_PREFIX_RE = re.compile(
    r"^(?P<expr>"
    r"(?:"
    r"\[[^\]]+\]\s*[xX×*]\s*\d+"
    r"|\([^)]+\)\s*[xX×*]\s*(?:\([^)]+\)|\d+(?:[.,]\d+)?)"
    r"|\d+[²³]?\s*[xX×*]\s*\d+(?:[.,]\d+)?"
    r")"
    r"(?:\s*(?:\+|\s)\s*"
    r"(?:"
    r"\[[^\]]+\]\s*[xX×*]\s*\d+"
    r"|\([^)]+\)\s*(?:[xX×*]|\+)\s*(?:\([^)]+\)|\d+(?:[.,]\d+)?)"
    r"|\d+\s*\+\s*\d+\s*[xX×*]\s*\d+(?:[.,]\d+)?"
    r"|\d+[²³]?\s*(?:[xX×*]|\+)\s*\d+(?:[.,]\d+)?"
    r")"
    r")*"
    r")\s*(?P<name>[a-zA-ZáéíóúÁÉÍÓÚñÑ].*)$"
)

SETS_SUFFIX_RE = re.compile(
    r"^(?P<name>[a-zA-ZáéíóúÁÉÍÓÚñÑ][^0-9(]*?)\s+"
    r"(?P<expr>"
    r"(?:\([^)]+\)|\d+)\s*[xX×*]\s*\d+(?:[.,]\d+)?"
    r"(?:\s*\+\s*(?:\([^)]+\)|\d+)\s*[xX×*]\s*\d+(?:[.,]\d+)?)*"
    r")\s*$"
)


def parse_exercise_line(line: str) -> Optional[Dict[str, Any]]:
    s = line.strip()
    if not s:
        return None

    # Caso especial: "9 con lo mismo que antes press inclinado mancuernas"
    if s.lower().startswith("9 con lo mismo que antes"):
        canonical, name_note = normalize_exercise_name("press inclinado mancuernas")
        return {
            "name": canonical,
            "rawName": "press inclinado mancuernas",
            "sets": [{"reps": 9, "weight": None}],
            "note": "con lo mismo que antes (pendiente de cruzar con Excel)",
            "raw": s,
        }

    # Caso especial: aclaración entre paréntesis de la línea anterior (2026-01-23)
    if s.startswith("(3’ activo"):
        return None

    # Caso especial: solo número + ejercicio (ej. "100 gemelos parado", "75 isometricos quads", "5 antebrazo", "35 excéntrica extensión quads")
    num_only_m = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s+([a-zA-ZáéíóúÁÉÍÓÚñÑ].+)", s)
    if num_only_m and not re.search(r"\d\s*[xX×*]\s*\d", s):
        val = to_num(num_only_m.group(1))
        raw_name = num_only_m.group(2).strip()
        canonical, name_note = normalize_exercise_name(raw_name)
        note_parts = [p for p in [name_note, "solo carga/valor registrado"] if p]
        return {
            "name": canonical,
            "rawName": raw_name,
            "sets": [{"reps": None, "weight": val}],
            "note": "; ".join(note_parts),
            "raw": s,
        }

    # Caso principal 1: series al principio -> "(15+15+15)x30 extensión quads"
    m = SETS_PREFIX_RE.match(s)
    if m:
        sets, expr_notes = parse_set_expression(m.group("expr"))
        raw_name = m.group("name").strip()
        canonical, name_note = normalize_exercise_name(raw_name)
        all_notes = [n for n in ([name_note] + expr_notes) if n]
        return {
            "name": canonical,
            "rawName": raw_name,
            "sets": sets,
            "note": "; ".join(all_notes) if all_notes else None,
            "raw": s,
        }

    # Caso principal 2: ejercicio al principio -> "press banca (9+7+7) × 70"
    m = SETS_SUFFIX_RE.match(s)
    if m:
        sets, expr_notes = parse_set_expression(m.group("expr"))
        raw_name = m.group("name").strip()
        canonical, name_note = normalize_exercise_name(raw_name)
        all_notes = [n for n in ([name_note] + expr_notes) if n]
        return {
            "name": canonical,
            "rawName": raw_name,
            "sets": sets,
            "note": "; ".join(all_notes) if all_notes else None,
            "raw": s,
        }

    # Caso 3: ejercicio sin números (ej: "movilidad hombros", "manguitos rotadores", "antebrazo polea")
    canonical, name_note = normalize_exercise_name(s)
    return {
        "name": canonical,
        "rawName": s,
        "sets": [],
        "note": name_note,
        "raw": s,
    }


def parse_message_to_session(record: Dict[str, str]) -> Optional[Dict[str, Any]]:
    # Excluir rutina de kinesiología/Bossu de 2022-06-15
    if record["date_iso"] == "2022-06-15":
        return None

    gym = ""
    tag = ""
    exercises: List[Dict[str, Any]] = []
    skip_other_person = False

    for raw_ln in record["message"].splitlines():
        s = raw_ln.strip()
        if not s:
            continue
        low = s.lower()

        # En 2024-08-12 hay bloque "Javi" y bloque "Mateo" -> conservar solo Javi
        if low == "javi":
            skip_other_person = False
            continue
        if low == "mateo":
            skip_other_person = True
            continue
        if skip_other_person:
            continue

        # Detectar sede / gym
        if low in VENUE_MAP:
            gym = VENUE_MAP[low]
            continue

        # Detectar etiqueta de plan/día
        if TAG_LINE_RE.match(s):
            tag = s
            continue

        parsed = parse_exercise_line(s)
        if parsed is not None:
            exercises.append(parsed)

    if not exercises:
        return None

    hhmm = record["time"][:5]
    return {
        "id": f"wpp-{record['date_iso']}-{hhmm.replace(':', '')}",
        "date": record["date_iso"],
        "time": hhmm,
        "gym": gym,
        "tag": tag,
        "source": "whatsapp",
        "exercises": exercises,
    }


def merge_same_session_messages(sessions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Une mensajes enviados uno por ejercicio dentro de los 90 minutos
    (ej. 2023-11-14 y 2023-11-15) en una única sesión de entrenamiento.
    """
    merged: List[Dict[str, Any]] = []
    for sess in sessions:
        if merged:
            prev = merged[-1]
            dt_prev = datetime.strptime(f"{prev['date']} {prev['time']}", "%Y-%m-%d %H:%M")
            dt_curr = datetime.strptime(f"{sess['date']} {sess['time']}", "%Y-%m-%d %H:%M")
            diff_min = (dt_curr - dt_prev).total_seconds() / 60.0
            # Unir solo si son de la misma fecha, <= 90 min y al menos uno tiene <= 2 ejercicios
            if (
                prev["date"] == sess["date"]
                and 0 <= diff_min <= 90
                and (len(prev["exercises"]) <= 2 or len(sess["exercises"]) <= 2)
                and (not prev["gym"] or not sess["gym"] or prev["gym"] == sess["gym"])
            ):
                prev["exercises"].extend(sess["exercises"])
                if not prev["gym"] and sess["gym"]:
                    prev["gym"] = sess["gym"]
                if not prev["tag"] and sess["tag"]:
                    prev["tag"] = sess["tag"]
                continue
        merged.append(sess)
    return merged


def main() -> int:
    clean_path = Path("data/wpp_gym_clean.json")
    out_path = Path("data/workouts.json")

    raw_records = json.loads(clean_path.read_text(encoding="utf-8"))
    sessions = []
    for rec in raw_records:
        sess = parse_message_to_session(rec)
        if sess:
            sessions.append(sess)

    sessions = merge_same_session_messages(sessions)

    # Deduplicar IDs por si dos sesiones ocurren el mismo minuto
    seen_ids: Dict[str, int] = {}
    for s in sessions:
        base_id = s["id"]
        if base_id in seen_ids:
            seen_ids[base_id] += 1
            s["id"] = f"{base_id}-{seen_ids[base_id]}"
        else:
            seen_ids[base_id] = 1

    out_path.write_text(
        json.dumps(sessions, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    total_ex = sum(len(s["exercises"]) for s in sessions)
    total_sets = sum(len(ex["sets"]) for s in sessions for ex in s["exercises"])
    unique_ex = len({ex["name"] for s in sessions for ex in s["exercises"]})
    print(f"Sesiones generadas : {len(sessions)}")
    print(f"Ejercicios totales : {total_ex} ({unique_ex} ejercicios únicos)")
    print(f"Series totales     : {total_sets}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
