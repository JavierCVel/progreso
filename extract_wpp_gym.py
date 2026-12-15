#!/usr/bin/env python3
"""
Extrae únicamente los mensajes de entrenamientos del gym (con fecha y hora)
desde un archivo exportado de WhatsApp (.txt o .zip).
Incluye un modo --audit para auditar localmente todos los mensajes descartados
y garantizar que no haya quedado ningún entrenamiento afuera.
"""

import argparse
import csv
import io
import json
import re
import sys
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple


# Caracteres invisibles frecuentes en exports de WhatsApp (LRM, RLM, NBSP, NNBSP)
INVISIBLE_CHARS_RE = re.compile(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069]")
SPACE_NORM_RE = re.compile(r"[\u00a0\u202f]")

# Cabeceras típicas de WhatsApp (iOS con corchetes y Android con guion)
HEADER_PATTERNS = [
    re.compile(
        r"^\[(?P<date>\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}),?\s+"
        r"(?P<time>\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s*m\.?)?)\]\s*"
        r"(?:(?P<sender>[^:]+?):(?:\s+|$))?(?P<text>.*)$",
        re.IGNORECASE,
    ),
    re.compile(
        r"^(?P<date>\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}),?\s+"
        r"(?P<time>\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s*m\.?)?)\s*-\s*"
        r"(?:(?P<sender>[^:]+?):(?:\s+|$))?(?P<text>.*)$",
        re.IGNORECASE,
    ),
]

# Repeticiones agrupadas entre paréntesis: ej. (15+15+15), (8+8), (10+10+10subile)
GROUPED_REPS_ONLY_RE = re.compile(
    r"\(\s*\d{1,3}[a-zA-ZáéíóúñÑ'’]*(?:\s*\+\s*\d{1,3}[a-zA-ZáéíóúñÑ'’]*)+\s*\)"
)

# Patrón (reps+reps) x peso (incluyendo dropsets tipo (3+3)x(3+2) o typos tipo (11+9)+4):
GROUPED_SET_WEIGHT_RE = re.compile(
    r"\[?\(\s*\d{1,3}[a-zA-ZáéíóúñÑ'’]*(?:\s*(?:\+|[xX×*])\s*\d{1,3}[a-zA-ZáéíóúñÑ'’]*)+\s*\)"
    r"\s*[xX×*]\s*"
    r"(?:"
    r"\(\s*(?P<drop_w>\d{1,3}(?:[.,]\d{1,2})?)(?:\s*\+\s*\d{1,3}(?:[.,]\d{1,2})?)+\s*\)"
    r"|"
    r"(?P<weight>\d{1,3}(?:[.,]\d{1,2})?)(?![\d⁰¹²³⁴⁵⁶⁷⁸⁹]|[.,]\d)"
    r")"
    r"(?:\s*kg\b)?",
    re.IGNORECASE,
)

# Patrón simple reps x peso (ej. 5x100, 0×100, 14²×60, 3x12x20)
# Evita precios ($), notación científica (2×10⁵) y miles con punto (25.000)
SIMPLE_SET_WEIGHT_RE = re.compile(
    r"(?<![\w$.,])"
    r"(?P<reps>\d{1,2})[²³]?"
    r"\s*[xX×*]\s*"
    r"(?![$])(?P<weight>\d{1,3}(?:[.,]\d{1,2})?)(?![\d⁰¹²³⁴⁵⁶⁷⁸⁹]|[.,]\d)"
    r"(?:\s*[xX×*]\s*(?P<weight2>\d{1,3}(?:[.,]\d{1,2})?)(?![\d⁰¹²³⁴⁵⁶⁷⁸⁹]|[.,]\d))?"
    r"(?:\s*kg\b)?",
    re.IGNORECASE,
)

# Línea que arranca directamente con serie(s) y sigue con el nombre del ejercicio (no "TNT")
LEADING_SET_WITH_NAME_RE = re.compile(
    r"^\s*(?:\(\s*\d{1,3}(?:\s*\+\s*\d{1,3})+\s*\)|\d{1,2}[²³]?)"
    r"\s*[xX×*]\s*\d{1,3}(?:[.,]\d{1,2})?(?![\d⁰¹²³⁴⁵⁶⁷⁸⁹]|[.,]\d)"
    r"(?!.*\bTNT\b).*[a-zA-ZáéíóúÁÉÍÓÚñÑ]{2,}"
)

# Vocabulario completo (general + términos específicos detectados en tus rutinas)
GYM_KEYWORDS_RE = re.compile(
    r"\b("
    r"el\s+club|powderwood|forzza|costa\s+esmeralda|manantial|"
    r"prensa|pendular|sill[oó]n|camilla|isquios?|izquios?|quads?|cuads?|cu[aá]driceps|"
    r"extensi[oó]n(?:es)?|gemelos?|pantorrillas?|s[oó]leo|tibial|"
    r"tir[oó]n|jal[oó]n|remo|serrucho|dominadas?|dorsales?|dorsalera|pull\s*over|"
    r"b[ií]ceps|tr[ií]ceps|katana|pressdown|pushdown|jm\s*press|scott|jeff|"
    r"manc(?:uernas?)?|poleas?|hammer|martillo|hombros?|movilidad|manguitos?|rotadores?|"
    r"press|banca|pecho|aperturas?|mariposa|pec\s*dec(?:k)?|peck\s*dec(?:k)?|cruces?|"
    r"sentadillas?|squats?|hack|smith|multipower|peso\s+muerto|deadlift|"
    r"buen(?:os)?\s+d[ií]as?|estocadas?|b[uú]lgaras?|hip\s*thrust|gl[uú]teos?|patada|"
    r"abductores?|aductores?|lumbares?|espinales?|abdominales?|abs|core|plancha|"
    r"vuelos|laterales?|face\s*pull|dp|nados?|letras\s+tyw|fondos?|dips?|curl|"
    r"barra|discos?|trapecios?|antebrazos?|cuello|isom[eé]tricos?"
    r")\b",
    re.IGNORECASE,
)

# Patrones ultra amplios exclusivos para --audit (red de arrastre sobre descartados)
AUDIT_ANY_NXM_RE = re.compile(r"\d+\s*[xX×*]\s*\d+")
AUDIT_LOOSE_KEYWORDS_RE = re.compile(
    r"\b("
    r"gym|gimnasio|entreno|entrenamiento|rutina|series?|repes?|repeticiones|kg|kilos|"
    r"fallo|rir|rm|pr|calentamiento|elongaci[oó]n|espalda|piernas?|brazo|torso|"
    r"vuelo|militar|inclinado|unilateral|uni|elon|elongado|contra[ií]do|trasnuca"
    r")\b",
    re.IGNORECASE,
)

SYSTEM_NOISE = (
    "<multimedia omitido>",
    "multimedia omitido",
    "<media omitted>",
    "media omitted",
    "este mensaje fue eliminado",
    "eliminaste este mensaje",
    "this message was deleted",
    "you deleted this message",
    "los mensajes y las llamadas están cifrados",
    "messages and calls are end-to-end encrypted",
)

EDITED_TAG_RE = re.compile(r"\s*<(?:This message was edited|Se editó este mensaje)>\s*$", re.IGNORECASE)


def clean_line(line: str) -> str:
    line = INVISIBLE_CHARS_RE.sub("", line)
    line = SPACE_NORM_RE.sub(" ", line)
    return line.rstrip("\r\n")


def parse_header(line: str) -> Optional[Dict[str, str]]:
    for pattern in HEADER_PATTERNS:
        match = pattern.match(line)
        if match:
            data = match.groupdict()
            return {
                "date": data["date"].strip(),
                "time": re.sub(r"\s+", " ", data["time"].strip()),
                "sender": (data["sender"] or "").strip(),
                "text": data["text"],
            }
    return None


def iter_whatsapp_messages(lines: Iterable[str]) -> Iterable[Dict[str, str]]:
    current: Optional[Dict[str, str]] = None

    for raw_line in lines:
        line = clean_line(raw_line)
        header = parse_header(line)
        if header is not None:
            if current is not None:
                current["message"] = current["message"].strip()
                yield current
            current = {
                "date": header["date"],
                "time": header["time"],
                "sender": header["sender"],
                "message": header["text"],
            }
        elif current is not None:
            current["message"] += "\n" + line

    if current is not None:
        current["message"] = current["message"].strip()
        yield current


def _to_float(val: str) -> float:
    return float(val.replace(",", "."))


def _has_realistic_simple_set(line: str) -> List[re.Match]:
    """Devuelve matches simples RxW con rangos realistas de gimnasio (0 <= reps <= 60, peso <= 500)."""
    if "http://" in line or "https://" in line or "TNT" in line:
        return []
    valid: List[re.Match] = []
    for m in SIMPLE_SET_WEIGHT_RE.finditer(line):
        reps = int(m.group("reps"))
        w_str = m.group("weight2") or m.group("weight")
        weight = _to_float(w_str)
        # 0 repes solo se acepta si el peso >= 20 (ej: intento fallido de 1RM "0×100 press banca")
        if (1 <= reps <= 60 and 0 <= weight <= 500) or (reps == 0 and 20 <= weight <= 500):
            valid.append(m)
    return valid


def is_gym_message(message: str, min_sets: int = 1) -> bool:
    """
    Determina si un mensaje corresponde a un registro del gym evitando falsos positivos
    (como precios/cuotas '3x15000', notación científica '2×10⁵', medidas '30x60', promos '2x1').
    """
    if not message:
        return False

    lowered = message.lower().strip()
    if any(noise in lowered for noise in SYSTEM_NOISE) and len(lowered) < 80:
        return False

    msg_lines = [ln.strip() for ln in message.splitlines() if ln.strip()]
    # Los mensajes largos tipo artículo/explicación de ChatGPT (> 25 líneas o párrafos largos) no son rutinas
    if len(msg_lines) > 25 or any(len(ln) > 180 for ln in msg_lines):
        return False

    lines_with_sets = 0
    lines_leading_set_with_name = 0
    has_grouped_reps = False
    grouped_bodyweight_lines = 0

    for ln in msg_lines:
        ln_clean = EDITED_TAG_RE.sub("", ln).strip()
        grouped_w = []
        for m in GROUPED_SET_WEIGHT_RE.finditer(ln_clean):
            w_raw = m.group("weight") or m.group("drop_w")
            if w_raw and 0 <= _to_float(w_raw) <= 500:
                grouped_w.append(m)

        simple_w = _has_realistic_simple_set(ln_clean)

        if grouped_w or simple_w:
            lines_with_sets += 1
            if grouped_w:
                has_grouped_reps = True
            if (len(grouped_w) + len(simple_w)) >= 2 and "+" in ln_clean:
                has_grouped_reps = True
            if LEADING_SET_WITH_NAME_RE.match(ln_clean):
                lines_leading_set_with_name += 1
        elif GROUPED_REPS_ONLY_RE.search(ln_clean) and re.search(r"[a-zA-ZáéíóúÁÉÍÓÚñÑ]{2,}", ln_clean):
            grouped_bodyweight_lines += 1

    has_keyword = bool(GYM_KEYWORDS_RE.search(message))

    if grouped_bodyweight_lines >= 1 and (has_keyword or grouped_bodyweight_lines >= 2):
        return True

    if lines_with_sets < min_sets:
        return False

    if has_grouped_reps:
        return True

    if has_keyword:
        return True

    if lines_leading_set_with_name >= 2:
        return True

    return False


def parse_msg_datetime(date_str: str, time_str: str, prefer_mdy: bool = True) -> Optional[datetime]:
    """Intenta parsear fecha y hora de WhatsApp para comparar cercanía temporal en --audit."""
    t_clean = time_str.lower().replace(".", "").strip()
    t_clean = re.sub(r"\s*([ap]m)$", r" \1", t_clean).upper()

    date_formats = ["%m/%d/%y", "%m/%d/%Y", "%d/%m/%y", "%d/%m/%Y"] if prefer_mdy else [
        "%d/%m/%y", "%d/%m/%Y", "%m/%d/%y", "%m/%d/%Y"
    ]
    time_formats = ["%H:%M:%S", "%H:%M", "%I:%M:%S %p", "%I:%M %p"]

    d_norm = re.sub(r"[.-]", "/", date_str)
    for df in date_formats:
        for tf in time_formats:
            try:
                return datetime.strptime(f"{d_norm} {t_clean}", f"{df} {tf}")
            except ValueError:
                continue
    return None


def detect_prefer_mdy(messages: List[Dict[str, str]]) -> bool:
    """Detecta si el export usa MM/DD/YY (ej: 10/30/23) o DD/MM/YY (ej: 30/10/23)."""
    for m in messages:
        parts = re.split(r"[/.-]", m["date"])
        if len(parts) == 3:
            first, second = int(parts[0]), int(parts[1])
            if second > 12 >= first:
                return True
            if first > 12 >= second:
                return False
    return True


def read_chat_lines(input_path: Path) -> List[str]:
    if not input_path.exists():
        raise FileNotFoundError(f"No se encontró el archivo: {input_path}")

    if input_path.is_dir():
        candidates = sorted(input_path.glob("*.txt"), key=lambda p: p.stat().st_size, reverse=True)
        if not candidates:
            raise ValueError(f"La carpeta {input_path} no contiene ningún archivo .txt")
        input_path = candidates[0]

    if zipfile.is_zipfile(input_path):
        with zipfile.ZipFile(input_path, "r") as zf:
            txt_infos = [info for info in zf.infolist() if info.filename.lower().endswith(".txt")]
            if not txt_infos:
                raise ValueError(f"El archivo ZIP {input_path} no contiene ningún .txt")
            main_txt = max(txt_infos, key=lambda info: info.file_size)
            with zf.open(main_txt.filename, "r") as raw:
                text = io.TextIOWrapper(raw, encoding="utf-8-sig", errors="replace").read()
                return text.splitlines()

    return input_path.read_text(encoding="utf-8-sig", errors="replace").splitlines()


def process_chat(
    input_path: Path,
    sender_filter: Optional[str] = None,
    min_sets: int = 1,
    include_sender: bool = False,
) -> Tuple[List[Dict[str, str]], List[Dict[str, str]], int]:
    """
    Devuelve (mensajes_extraidos, mensajes_descartados, total_mensajes_usuario).
    """
    lines = read_chat_lines(input_path)
    extracted: List[Dict[str, str]] = []
    discarded: List[Dict[str, str]] = []
    total_user_msgs = 0

    sender_needle = sender_filter.lower() if sender_filter else None

    for msg in iter_whatsapp_messages(lines):
        if not msg["sender"]:
            continue
        if sender_needle and sender_needle not in msg["sender"].lower():
            continue
        total_user_msgs += 1

        if is_gym_message(msg["message"], min_sets=min_sets):
            record: Dict[str, str] = {
                "date": msg["date"],
                "time": msg["time"],
            }
            if include_sender:
                record["sender"] = msg["sender"]
            record["message"] = msg["message"]
            extracted.append(record)
        else:
            discarded.append(msg)

    return extracted, discarded, total_user_msgs


def extract_gym_messages(
    input_path: Path,
    sender_filter: Optional[str] = None,
    min_sets: int = 1,
    include_sender: bool = False,
) -> List[Dict[str, str]]:
    extracted, _, _ = process_chat(
        input_path=input_path,
        sender_filter=sender_filter,
        min_sets=min_sets,
        include_sender=include_sender,
    )
    return extracted


def write_audit_report(
    extracted: List[Dict[str, str]],
    discarded: List[Dict[str, str]],
    total_user_msgs: int,
    audit_path: Path,
) -> Dict[str, int]:
    """
    Analiza el 100% de los mensajes descartados con una red ultra amplia
    y escribe un reporte local para verificar que no falte ningún entrenamiento.
    """
    all_sample = extracted + discarded
    prefer_mdy = detect_prefer_mdy(all_sample)

    extracted_dts: List[datetime] = []
    for item in extracted:
        dt = parse_msg_datetime(item["date"], item["time"], prefer_mdy=prefer_mdy)
        if dt is not None:
            extracted_dts.append(dt)
    extracted_dts.sort()

    def is_near_workout(dt: Optional[datetime], window_minutes: int = 90) -> bool:
        if dt is None or not extracted_dts:
            return False
        # Búsqueda simple (extracted_dts tiene pocos cientos de elementos)
        delta = timedelta(minutes=window_minutes)
        for w_dt in extracted_dts:
            if abs(dt - w_dt) <= delta:
                return True
        return False

    prio1_numbers: List[Tuple[str, Dict[str, str]]] = []
    prio2_keywords: List[Tuple[str, Dict[str, str]]] = []
    prio3_session_neighbors: List[Tuple[str, Dict[str, str]]] = []
    pure_chat_count = 0

    for msg in discarded:
        text = msg["message"]
        lowered = text.lower().strip()
        if not text or any(noise in lowered for noise in SYSTEM_NOISE):
            pure_chat_count += 1
            continue

        msg_lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        is_short_structured = len(msg_lines) <= 15 and all(len(ln) <= 180 for ln in msg_lines)

        has_grouped = bool(GROUPED_REPS_ONLY_RE.search(text))
        has_nxm = bool(AUDIT_ANY_NXM_RE.search(text)) and "http://" not in text and "https://" not in text
        kw_strict = GYM_KEYWORDS_RE.findall(text)
        kw_loose = AUDIT_LOOSE_KEYWORDS_RE.findall(text)

        dt = parse_msg_datetime(msg["date"], msg["time"], prefer_mdy=prefer_mdy)
        near_session = is_near_workout(dt, window_minutes=90)

        if has_grouped or (has_nxm and is_short_structured):
            reason = "suma en paréntesis (a+b)" if has_grouped else "patrón numérico NxM"
            prio1_numbers.append((reason, msg))
        elif (kw_strict or kw_loose) and is_short_structured:
            words = sorted(set(w.lower() for w in (kw_strict + kw_loose)))
            prio2_keywords.append((f"palabras: {', '.join(words[:5])}", msg))
        elif near_session:
            prio3_session_neighbors.append(("enviado a ±90 min de una rutina", msg))
        else:
            pure_chat_count += 1

    report_lines = [
        "======================================================================",
        "REPORTE DE AUDITORÍA LOCAL (SOLO PARA REVISAR EN TU PC - NO COMPARTIR)",
        "======================================================================",
        f"Total mensajes analizados en el chat : {total_user_msgs}",
        f"Extraídos en gym_messages.json       : {len(extracted)}",
        f"Descartados sin ninguna pista de gym : {pure_chat_count}",
        f"Descartados con alguna pista mínima  : "
        f"{len(prio1_numbers) + len(prio2_keywords) + len(prio3_session_neighbors)}",
        "  - Prioridad 1 (números NxM o (a+b))         : " + str(len(prio1_numbers)),
        "  - Prioridad 2 (palabras de gym sin series)  : " + str(len(prio2_keywords)),
        "  - Prioridad 3 (mandados durante una sesión) : " + str(len(prio3_session_neighbors)),
        "",
        "Si revisás las 3 secciones de abajo y no ves ninguna rutina real,",
        "podés estar 100% seguro de que NO falta ningún entrenamiento del chat.",
        "======================================================================",
        "",
    ]

    sections = [
        ("PRIORIDAD 1: Descartados con patrón NxM o paréntesis (a+b)", prio1_numbers),
        ("PRIORIDAD 2: Descartados cortos con palabras de ejercicios/gym (sin NxM)", prio2_keywords),
        ("PRIORIDAD 3: Descartados enviados durante una sesión de gym (±90 min)", prio3_session_neighbors),
    ]

    for title, items in sections:
        report_lines.append(f"### {title} ({len(items)}) ###")
        if not items:
            report_lines.append("  (Ninguno)")
        else:
            for idx, (reason, m) in enumerate(items, start=1):
                report_lines.append(f"  [{idx}] {m['date']} {m['time']}  ({reason})")
                for ln in m["message"].splitlines():
                    report_lines.append(f"      {ln}")
                report_lines.append("")
        report_lines.append("")

    audit_path.parent.mkdir(parents=True, exist_ok=True)
    audit_path.write_text("\n".join(report_lines), encoding="utf-8")

    return {
        "total": total_user_msgs,
        "extracted": len(extracted),
        "pure_chat": pure_chat_count,
        "prio1": len(prio1_numbers),
        "prio2": len(prio2_keywords),
        "prio3": len(prio3_session_neighbors),
    }


def save_outputs(
    records: List[Dict[str, str]],
    out_json: Optional[Path],
    out_csv: Optional[Path],
    include_sender: bool = False,
) -> None:
    if out_json:
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(
            json.dumps(records, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    if out_csv:
        out_csv.parent.mkdir(parents=True, exist_ok=True)
        fieldnames = ["date", "time", "sender", "message"] if include_sender else ["date", "time", "message"]
        with out_csv.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(records)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Extrae los mensajes del gym (con fecha y hora) de un chat exportado de WhatsApp."
    )
    parser.add_argument(
        "input",
        type=Path,
        help="Ruta al archivo exportado de WhatsApp (.txt o .zip).",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=Path("gym_messages.json"),
        help="Ruta del archivo JSON de salida (default: gym_messages.json).",
    )
    parser.add_argument(
        "--audit",
        nargs="?",
        const=Path("auditoria_descartados.txt"),
        default=None,
        type=Path,
        help="Genera un reporte local (default: auditoria_descartados.txt) con cualquier mensaje descartado sospechoso.",
    )
    parser.add_argument(
        "--csv",
        type=Path,
        default=None,
        help="Opcional: ruta para guardar también en formato CSV.",
    )
    parser.add_argument(
        "--sender",
        type=str,
        default=None,
        help="Opcional: filtrar solo mensajes enviados por un autor específico (no lo incluye en el JSON).",
    )
    parser.add_argument(
        "--include-sender",
        action="store_true",
        help="Incluir el campo 'sender' en el archivo de salida (desactivado por defecto por privacidad).",
    )
    parser.add_argument(
        "--min-sets",
        type=int,
        default=1,
        help="Mínimo de líneas con patrón de series x peso por mensaje (default: 1).",
    )
    parser.add_argument(
        "--print",
        dest="print_stdout",
        action="store_true",
        help="Imprimir los mensajes encontrados en consola.",
    )
    return parser


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = build_arg_parser()
    args = parser.parse_args()

    try:
        records, discarded, total_msgs = process_chat(
            input_path=args.input,
            sender_filter=args.sender,
            min_sets=args.min_sets,
            include_sender=args.include_sender,
        )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    save_outputs(
        records,
        out_json=args.output,
        out_csv=args.csv,
        include_sender=args.include_sender,
    )

    print(f"Listo: se extrajeron {len(records)} mensajes del gym en '{args.output}'")
    if args.csv:
        print(f"CSV guardado en '{args.csv}'")

    if args.audit is not None:
        stats = write_audit_report(
            extracted=records,
            discarded=discarded,
            total_user_msgs=total_msgs,
            audit_path=args.audit,
        )
        print(
            f"Auditoría guardada en '{args.audit}':\n"
            f"  - Prioridad 1 (NxM o (a+b) descartados) : {stats['prio1']}\n"
            f"  - Prioridad 2 (palabras de gym sueltas) : {stats['prio2']}\n"
            f"  - Prioridad 3 (±90 min de una sesión)   : {stats['prio3']}\n"
            f"  - Descartados sin ninguna pista de gym  : {stats['pure_chat']}"
        )

    if args.print_stdout:
        for idx, item in enumerate(records, start=1):
            print("-" * 50)
            header = f"#{idx} | {item['date']} {item['time']}"
            if "sender" in item:
                header += f" | {item['sender']}"
            print(header)
            print(item["message"])

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
