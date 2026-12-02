"""pytest — o template é gerado em memória com ezdxf (nenhum desenho real no repositório)."""

import io
import sys
from pathlib import Path

import ezdxf
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from dxf_fill import PlantaInvalida, preencher  # noqa: E402

CAMPOS_OK = {
    "CLIENTE": "CLIENTE SINTETICO",
    "POT_CC_KWP": "5,50",
    "MOD_MODELO": "MX-550",
    "INV1_MODELO": "IV-5K",
    "INV1_DISJ_A": "32",
    "INV1_MPPT1_STR": "1",
    "NOTA_ENGENHARIA": "",
}


def template(extra_textos=(), mppt_strings=1) -> str:
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    msp.add_line((0, 0), (100, 0))
    msp.add_circle((50, 50), 10)
    msp.add_lwpolyline([(0, 0), (10, 10), (20, 0)])
    msp.add_text("CLIENTE: {{CLIENTE}}")
    msp.add_text("{{POT_CC_KWP}} kWp")
    msp.add_mtext("MÓDULO {{MOD_MODELO}}\\PINVERSOR {{INV1_MODELO}}")
    quadro = " ".join(f"STRING {i + 1}" for i in range(mppt_strings))
    msp.add_text(f"{quadro} {{{{INV1_MPPT1_MOD}}}}")
    blk = doc.blocks.new("DISJ")
    blk.add_line((0, 0), (5, 5))
    blk.add_attdef("CORRENTE", (0, 0))
    ins = msp.add_blockref("DISJ", (200, 0))
    ins.add_attrib("CORRENTE", "{{INV1_DISJ_A}} A")
    msp.add_text("{{NOTA_ENGENHARIA}}")
    for t in extra_textos:
        msp.add_text(t)
    buf = io.StringIO()
    doc.write(buf)
    return buf.getvalue()


def textos(dxf: str) -> list[str]:
    doc = ezdxf.read(io.StringIO(dxf))
    out = []
    for e in doc.modelspace():
        if e.dxftype() == "TEXT":
            out.append(e.dxf.text)
        elif e.dxftype() == "MTEXT":
            out.append(e.text)
        elif e.dxftype() == "INSERT":
            out.extend(a.dxf.text for a in e.attribs)
    return out


def test_preenche_text_mtext_e_atributo_de_bloco():
    final, rel = preencher(template(), CAMPOS_OK)
    t = " | ".join(textos(final))
    assert "CLIENTE: CLIENTE SINTETICO" in t
    assert "5,50 kWp" in t
    assert "MX-550" in t and "IV-5K" in t
    assert "32 A" in t
    assert "{{" not in t
    assert rel["marcadores_preenchidos"] >= 5


def test_geometria_intacta():
    tpl = template()
    final, rel = preencher(tpl, CAMPOS_OK)
    tipos = lambda d: sorted(e.dxftype() for e in ezdxf.read(io.StringIO(d)).modelspace())  # noqa: E731
    assert tipos(tpl) == tipos(final)
    assert rel["entidades_graficas"] > 0


def test_obrigatorio_vazio_nao_gera_planta():
    with pytest.raises(PlantaInvalida, match="INV1_DISJ_A"):
        preencher(template(), {**CAMPOS_OK, "INV1_DISJ_A": ""})


def test_opcional_e_marcador_sem_campo_viram_traco_com_aviso():
    final, rel = preencher(template(extra_textos=["UC {{UC}}"]), CAMPOS_OK)
    assert "UC -" in textos(final)
    assert rel["marcadores_sem_campo"] == ["INV1_MPPT1_MOD", "UC"]


def test_campo_que_pode_ficar_vazio_some_sem_aviso():
    final, rel = preencher(template(), CAMPOS_OK)
    assert "" in textos(final)
    assert "NOTA_ENGENHARIA" not in rel["opcionais_vazios"]


def test_mtext_escapa_chaves_e_quebra_de_linha():
    final, _ = preencher(template(), {**CAMPOS_OK, "MOD_MODELO": "A{B}\nC"})
    assert any("A\\{B\\}\\PC" in t for t in textos(final))


def test_arranjo_desenhado_diferente_do_calculado_vira_aviso():
    _, rel = preencher(template(mppt_strings=2), {**CAMPOS_OK, "INV1_MPPT1_STR": "1"})
    assert rel["arranjo_diferente_do_desenho"] == ["INV1 MPPT 1: desenho 2 × cálculo 1 string(s)"]


def test_dwg_e_rejeitado_com_mensagem_clara():
    with pytest.raises(PlantaInvalida, match="DWG"):
        preencher("AC1032" + "\0" * 100, CAMPOS_OK)
