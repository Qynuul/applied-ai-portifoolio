import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from flowcraft.coordinates import decimal_para_gms, gms_para_decimal, valida  # noqa: E402
from flowcraft.human_check import HumanCheck  # noqa: E402
from flowcraft.runner import InvalidParams, JobRunner, JobSpec, RunnerBusy, UnknownJob  # noqa: E402


# ------------------------------------------------------------------ runner
@pytest.fixture
def gate():
    return threading.Event()


@pytest.fixture
def runner(gate):
    finished = []

    def lento(ctx):
        gate.wait(2)
        return {"ok": 1}

    def falha(ctx):
        raise RuntimeError("portal fora do ar")

    def cancelavel(ctx):
        while not ctx.cancelled():
            gate.wait(0.01)
        return {"parou": True}

    reg = {
        "lento": JobSpec("Lento", lento),
        "falha": JobSpec("Falha", falha),
        "cancelavel": JobSpec("Cancelável", cancelavel),
        "carga": JobSpec("Carga", lambda ctx: {}, required=("titulo", "potencia")),
    }
    r = JobRunner(reg, on_finish=finished.append)
    r.finished = finished
    yield r
    gate.set()
    r.stop()


def test_job_ok_e_callback(runner, gate):
    rec = runner.submit("lento", source="api", callback_url="https://exemplo.invalid/cb")
    gate.set()
    assert runner.wait_idle()
    assert rec.status == "ok" and rec.result == {"ok": 1}
    assert runner.finished == [rec]


def test_painel_ocupado_recusa_api_entra_na_fila(runner, gate):
    runner.submit("lento")
    with pytest.raises(RunnerBusy):
        runner.submit("lento")
    fila = runner.submit("lento", queue_if_busy=True, source="api")
    assert fila.status == "queued"
    gate.set()
    assert runner.wait_idle()
    assert fila.status == "ok"


def test_excecao_no_job_nao_derruba_o_runner(runner, gate):
    rec = runner.submit("falha")
    assert runner.wait_idle()
    assert rec.status == "error" and "portal fora do ar" in rec.error
    gate.set()
    assert runner.submit("lento").id  # continua aceitando jobs


def test_cancelamento_cooperativo(runner):
    rec = runner.submit("cancelavel")
    while runner.current is None:
        pass
    assert runner.cancel()
    assert runner.wait_idle()
    assert rec.status == "cancelled"


def test_job_desconhecido_e_parametros(runner):
    with pytest.raises(UnknownJob):
        runner.submit("nao_existe")
    with pytest.raises(InvalidParams, match="potencia"):
        runner.submit("carga", {"titulo": "X"})


def test_snapshot_nao_vaza_segredos(runner, gate):
    runner.submit("lento", {"senha_portal": "123", "token_api": "abc", "uf": "BA"}, callback_url="https://x.invalid")
    snap = runner.snapshot()
    gate.set()
    atual = snap["current"] or snap["history"][0]
    assert atual["params"] == {"uf": "BA"}
    assert atual["callback_url"] is True


# ------------------------------------------------------------------ human check
class Relogio:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def test_clique_so_vale_para_o_token_certo():
    hc = HumanCheck()
    s = hc.start("portal A", minutes=5, viewport=(1000, 500))
    assert not hc.click("token-errado", 0.5, 0.5)
    assert hc.click(s.token, 0.5, 0.2)
    assert hc.drain() == [(500, 100)]


def test_link_expira_e_encerra():
    rel = Relogio()
    hc = HumanCheck(clock=rel)
    s = hc.start("portal A", minutes=1)
    rel.t += 61
    assert not hc.click(s.token, 0.1, 0.1)
    assert s.status == "timeout"


def test_sessao_encerrada_nao_aceita_mais_clique_e_coordenada_fora_da_tela():
    hc = HumanCheck()
    s = hc.start("portal A", minutes=5)
    assert not hc.click(s.token, 1.5, 0.2)
    hc.finish("ok")
    assert not hc.click(s.token, 0.5, 0.5)


# ------------------------------------------------------------------ coordenadas
def test_decimal_para_gms_hemisferios():
    assert decimal_para_gms(-12.9714) == "12°58'17.04\"S"
    assert decimal_para_gms("-38,5014", longitude=True) == "38°30'05.04\"W"
    assert decimal_para_gms("abc") == ""


def test_ida_e_volta_preserva_a_coordenada():
    for v in (-12.9714, -38.5014, -8.0476, 0.0001):
        assert abs(gms_para_decimal(decimal_para_gms(v)) - v) < 1e-5


def test_arredondamento_nao_gera_60_segundos():
    assert "60.00" not in decimal_para_gms(-12.99999999)


def test_validacao_de_valores_vazios():
    assert not valida(None) and not valida(float("nan")) and not valida(" nan ")
    assert valida(-12.5) and valida("-12,5")
