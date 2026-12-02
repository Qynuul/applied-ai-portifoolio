"""FlowCraft · coordenadas para os formulários dos portais (graus decimais ↔ GMS)."""

from __future__ import annotations

import math
import re


def valida(v) -> bool:
    if v is None:
        return False
    if isinstance(v, float):
        return not math.isnan(v)
    if isinstance(v, str):
        return v.strip().lower() not in {"", "nan", "none"}
    return isinstance(v, int)


def decimal_para_gms(grau, longitude: bool = False) -> str:
    try:
        g = float(str(grau).replace(",", "."))
    except ValueError:
        return ""
    direcao = ("W" if longitude else "S") if g < 0 else ("E" if longitude else "N")
    g = abs(g)
    graus = int(g)
    minutos = int((g - graus) * 60)
    segundos = (g - graus - minutos / 60) * 3600
    if round(segundos, 2) >= 60:  # arredondamento empurrou para o próximo minuto
        segundos, minutos = 0.0, minutos + 1
    if minutos >= 60:
        minutos, graus = 0, graus + 1
    return f"{graus:02d}°{minutos:02d}'{segundos:05.2f}\"{direcao}"


def gms_para_decimal(gms: str) -> float:
    m = re.fullmatch(r"\s*(\d+)[°º]\s*(\d+)'\s*([\d.,]+)\"\s*([NSEW])\s*", gms)
    if not m:
        raise ValueError(f"Coordenada inválida: {gms!r}")
    g, mi, s, d = int(m.group(1)), int(m.group(2)), float(m.group(3).replace(",", ".")), m.group(4)
    return (g + mi / 60 + s / 3600) * (-1 if d in "SW" else 1)
