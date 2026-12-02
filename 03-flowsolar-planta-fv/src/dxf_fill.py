"""FlowSolar · preenchimento da planta DXF (versão sanitizada).

Troca cada marcador {{CAMPO}} de um template DXF pelos valores calculados no
dimensionamento. Garantias (o arquivo vai para a distribuidora, então o
"não estragar o desenho" é verificado, não presumido):

- só altera TEXTO (TEXT, MTEXT e atributos de bloco), nunca geometria;
- campo obrigatório vazio → a planta NÃO é gerada (erro explícito);
- campo opcional vazio ou marcador sem campo → "-" e aviso no relatório;
- nenhum marcador pode sobrar no arquivo final;
- ``doc.audit()`` sem erros;
- relendo o DXF gerado, as entidades gráficas (handle + tipo) são idênticas às do template;
- o arranjo de strings desenhado no template é comparado com o calculado, e a diferença vira aviso.
"""

from __future__ import annotations

import io
import re

import ezdxf
from ezdxf import recover

OBRIGATORIOS_PADRAO = frozenset({"CLIENTE", "POT_CC_KWP", "MOD_MODELO", "INV1_MODELO", "INV1_DISJ_A"})
PODE_FICAR_VAZIO = frozenset({"NOTA_ENGENHARIA"})
VAZIO = "-"
RX_TEXTO = re.compile(r"\{\{\s*([A-Za-z0-9_]+)\s*\}\}")
RX_MTEXT = re.compile(r"\\\{\\\{\s*([A-Za-z0-9_]+)\s*\\\}\\\}|\{\{([A-Za-z0-9_]+)\}\}")


class PlantaInvalida(ValueError):
    pass


def ler_dxf(conteudo: str):
    inicio = conteudo.lstrip("﻿")[:32]
    if re.match(r"AC10\d\d", inicio):
        raise PlantaInvalida("O template é um DWG, não um DXF. Salve como DXF ASCII.")
    if inicio.startswith("AutoCAD Binary DXF"):
        raise PlantaInvalida("O template é um DXF binário. Salve como DXF ASCII.")
    try:
        return ezdxf.read(io.StringIO(conteudo)), None
    except Exception as erro:  # noqa: BLE001 - tenta o modo de recuperação do ezdxf
        doc, auditor = recover.read(io.BytesIO(conteudo.encode("utf-8")))
        if auditor.has_errors:
            raise PlantaInvalida("Template com erros não recuperáveis.") from erro
        return doc, {"motivo": str(erro), "correcoes": len(auditor.fixes)}


def _escapar_mtext(texto: str) -> str:
    return (texto.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
            .replace("\r\n", "\n").replace("\n", "\\P"))


def _textos(doc):
    for bloco in doc.blocks:
        for e in bloco:
            t = e.dxftype()
            if t in ("TEXT", "MTEXT"):
                yield e, t
            elif t == "INSERT":
                for a in e.attribs:
                    yield a, "ATTRIB"


def _graficas(doc) -> dict[str, str]:
    return {e.dxf.handle: e.dxftype() for bloco in doc.blocks for e in bloco}


def _bruto(e, tipo) -> str:
    return (e.text if tipo == "MTEXT" else e.dxf.text) or ""


def preencher(conteudo: str, campos: dict, obrigatorios=OBRIGATORIOS_PADRAO) -> tuple[str, dict]:
    doc, recuperacao = ler_dxf(conteudo)
    antes = _graficas(doc)

    # arranjo desenhado: quantas "STRING n" o quadro de cada MPPT lista
    desenho: dict[tuple[int, int], int] = {}
    for e, tipo in _textos(doc):
        b = _bruto(e, tipo)
        for inv, mppt in set(re.findall(r"INV(\d+)_MPPT(\d+)_MOD", b)):
            if "STRING" in b.upper():
                desenho[(int(inv), int(mppt))] = len(re.findall(r"STRING\s*\d+", b, re.I))
    projeto = {}
    for k, v in campos.items():
        m = re.fullmatch(r"INV(\d+)_MPPT(\d+)_STR", k)
        if m and str(v).strip().isdigit():
            projeto[(int(m.group(1)), int(m.group(2)))] = int(v)
    divergencias = [
        f"INV{i} MPPT {m}: desenho {desenho.get((i, m))} × cálculo {projeto.get((i, m))} string(s)"
        for (i, m) in sorted(set(desenho) | set(projeto))
        if desenho.get((i, m)) != projeto.get((i, m))
    ]

    preenchidos, opcionais_vazios, sem_campo, obrig_vazios = {}, set(), set(), set()

    def valor(nome: str) -> str:
        v = "" if campos.get(nome) is None else str(campos.get(nome)).strip()
        if v:
            preenchidos[nome] = v
            return v
        if nome in PODE_FICAR_VAZIO:
            return ""
        if nome in obrigatorios:
            obrig_vazios.add(nome)
        elif nome in campos:
            opcionais_vazios.add(nome)
        else:
            sem_campo.add(nome)
        return VAZIO

    alterados = 0
    for e, tipo in _textos(doc):
        atual = _bruto(e, tipo)
        if tipo == "MTEXT":
            novo = RX_MTEXT.sub(lambda m: _escapar_mtext(valor(m.group(1) or m.group(2))), atual)
            if novo != atual:
                e.text = novo
                alterados += 1
        else:
            novo = RX_TEXTO.sub(lambda m: valor(m.group(1)).replace("\n", " "), atual)
            if novo != atual:
                e.dxf.text = novo
                alterados += 1

    erros = []
    if obrig_vazios:
        erros.append("obrigatório(s) sem valor: " + ", ".join(sorted(obrig_vazios)))
    for e, tipo in _textos(doc):
        if re.search(r"\{\{|\\\{\\\{", _bruto(e, tipo)):
            erros.append(f"marcador sobrando em {e.dxf.handle}")
    auditor = doc.audit()
    if auditor.has_errors:
        erros.extend(f"audit: {err.message}" for err in auditor.errors)
    if erros:
        raise PlantaInvalida("Planta não gerada: " + "; ".join(erros))

    buf = io.StringIO()
    doc.write(buf)
    final = buf.getvalue()

    relido, _ = ler_dxf(final)
    if _graficas(relido) != antes:
        raise PlantaInvalida("Conferência falhou: o desenho mudou após o preenchimento.")

    return final, {
        "textos_alterados": alterados,
        "marcadores_preenchidos": len(preenchidos),
        "opcionais_vazios": sorted(opcionais_vazios),
        "marcadores_sem_campo": sorted(sem_campo),
        "entidades_graficas": len(antes),
        "lido_em_recuperacao": bool(recuperacao),
        "arranjo_diferente_do_desenho": divergencias,
    }
