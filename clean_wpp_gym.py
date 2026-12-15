#!/usr/bin/env python3
"""
Limpia y consolida los mensajes crudos extraídos de WhatsApp (data/wpp_gym_raw.json):
- Quita la etiqueta '<This message was edited>' / '<Se editó este mensaje>'.
- Normaliza fechas MM/DD/YY a formato ISO YYYY-MM-DD ('date_iso').
- Une mensajes cortos de sede/aclaración (como '*BYO*') con la rutina enviada a continuación.
- Elimina borradores progresivos de una misma sesión (cuando se vence la ventana
  de 15 min de edición de WhatsApp y se reenvía el mensaje acumulando series).
"""

import argparse
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Dict, List


EDITED_TAG_RE = re.compile(
    r"\s*<(?:This message was edited|Se editó este mensaje)>\s*",
    re.IGNORECASE,
)

VENUE_ONLY_RE = re.compile(
    r"^\*?(el\s+club|gym\s+powderwood|forzza(?:\s+gym)?|costa\s+esmeralda|manantial|k2|byo|caro)\*?$",
    re.IGNORECASE,
)


def strip_edited_tag(text: str) -> str:
    lines = [EDITED_TAG_RE.sub("", ln).rstrip() for ln in text.splitlines()]
    return "\n".join(ln for ln in lines if ln.strip()).strip()


def parse_dt(date_str: str, time_str: str) -> datetime:
    return datetime.strptime(f"{date_str} {time_str}", "%m/%d/%y %H:%M:%S")


def extract_exercise_name(line: str) -> str:
    """Extrae las palabras del ejercicio ignorando números, paréntesis y signos."""
    no_sets = re.sub(r"[\d()+\[\]×*.,'’²³-]+", " ", line.lower())
    no_x = re.sub(r"\bx\b", " ", no_sets)
    words = [w for w in no_x.split() if len(w) > 1]
    return " ".join(words)


def first_exercise_signature(msg_text: str) -> str:
    """Devuelve el nombre normalizado del primer ejercicio (saltando línea de sede)."""
    for ln in msg_text.splitlines():
        s = ln.strip()
        if not s or VENUE_ONLY_RE.match(s):
            continue
        return extract_exercise_name(s)
    return ""


def is_progressive_draft(curr: Dict[str, str], nxt: Dict[str, str]) -> bool:
    """
    True si 'curr' es una versión parcial anterior de 'nxt' enviada dentro de los 90 min:
    - Mismo primer ejercicio (ej. 'press banca 9x70' -> 'press banca (9+7+7)x70\n...')
    - 'curr' tiene igual o menor cantidad de líneas que 'nxt'.
    """
    dt_curr = parse_dt(curr["date"], curr["time"])
    dt_nxt = parse_dt(nxt["date"], nxt["time"])
    diff_minutes = (dt_nxt - dt_curr).total_seconds() / 60.0
    if not (0 <= diff_minutes <= 90):
        return False

    curr_lines = [ln.strip() for ln in curr["message"].splitlines() if ln.strip()]
    nxt_lines = [ln.strip() for ln in nxt["message"].splitlines() if ln.strip()]
    if len(curr_lines) > len(nxt_lines):
        return False

    sig_curr = first_exercise_signature(curr["message"])
    sig_nxt = first_exercise_signature(nxt["message"])
    if not sig_curr or not sig_nxt:
        return False

    return sig_curr == sig_nxt


def clean_messages(raw_records: List[Dict[str, str]]) -> List[Dict[str, str]]:
    # 1. Limpiar etiquetas de edición y ordenar cronológicamente
    items: List[Dict[str, str]] = []
    for r in raw_records:
        items.append(
            {
                "date": r["date"],
                "time": r["time"],
                "message": strip_edited_tag(r["message"]),
            }
        )
    items.sort(key=lambda r: parse_dt(r["date"], r["time"]))

    # 2. Unir mensajes sueltos de sede (ej: "*BYO*") con la rutina siguiente (<= 90 min)
    merged: List[Dict[str, str]] = []
    i = 0
    while i < len(items):
        curr = items[i]
        lines = [ln.strip() for ln in curr["message"].splitlines() if ln.strip()]
        if (
            len(lines) == 1
            and VENUE_ONLY_RE.match(lines[0])
            and i + 1 < len(items)
            and 0 <= (parse_dt(items[i + 1]["date"], items[i + 1]["time"]) - parse_dt(curr["date"], curr["time"])).total_seconds() / 60.0 <= 90
        ):
            venue = lines[0].strip("*").strip()
            nxt = dict(items[i + 1])
            nxt["message"] = f"{venue}\n{nxt['message']}"
            items[i + 1] = nxt
            i += 1
            continue
        merged.append(curr)
        i += 1

    # 3. Filtrar borradores progresivos quedándonos con la versión final de la sesión
    cleaned: List[Dict[str, str]] = []
    for idx, curr in enumerate(merged):
        if idx + 1 < len(merged) and is_progressive_draft(curr, merged[idx + 1]):
            continue
        dt = parse_dt(curr["date"], curr["time"])
        cleaned.append(
            {
                "date_iso": dt.strftime("%Y-%m-%d"),
                "date": curr["date"],
                "time": curr["time"],
                "message": curr["message"],
            }
        )

    return cleaned


def main() -> int:
    parser = argparse.ArgumentParser(description="Limpia duplicados progresivos y normaliza mensajes del gym.")
    parser.add_argument(
        "-i",
        "--input",
        type=Path,
        default=Path("data/wpp_gym_raw.json"),
        help="Archivo JSON crudo de entrada (default: data/wpp_gym_raw.json).",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=Path("data/wpp_gym_clean.json"),
        help="Archivo JSON limpio de salida (default: data/wpp_gym_clean.json).",
    )
    args = parser.parse_args()

    raw_records = json.loads(args.input.read_text(encoding="utf-8"))
    cleaned = clean_messages(raw_records)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(cleaned, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Mensajes entrada: {len(raw_records)} -> Mensajes limpios: {len(cleaned)} ({args.output})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
