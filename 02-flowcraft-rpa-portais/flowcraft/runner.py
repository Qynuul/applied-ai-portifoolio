"""FlowCraft · runner de jobs em thread única (versão sanitizada, sem Playwright).

Por que uma thread só: a API síncrona do Playwright fica presa à thread que abriu
o navegador, e o job "attach" precisa reutilizar as abas abertas pelo "fazer".
Então todo job roda em sequência nesta thread; as interfaces (painel web, API
chamada pelo n8n) só chamam ``submit``/``cancel`` e leem ``snapshot``.

Semântica:
- painel com runner ocupado → recusa (``RunnerBusy``);
- API com ``queue_if_busy`` → entra na fila e, ao terminar, o resultado vai por callback;
- cancelamento é cooperativo: o job checa ``cancelled()`` em pontos seguros;
- ``to_dict`` nunca expõe senha nem a URL de callback.
"""

from __future__ import annotations

import queue
import threading
import time
import uuid
from collections import deque
from dataclasses import asdict, dataclass, field
from typing import Any, Callable


class RunnerBusy(RuntimeError):
    pass


class UnknownJob(KeyError):
    pass


class InvalidParams(ValueError):
    pass


@dataclass
class JobSpec:
    label: str
    fn: Callable[["JobContext"], dict]
    required: tuple[str, ...] = ()

    def validate(self, params: dict) -> None:
        faltando = [p for p in self.required if not str(params.get(p, "")).strip()]
        if faltando:
            raise InvalidParams(f"Parâmetro(s) obrigatório(s): {', '.join(faltando)}")


@dataclass
class JobRecord:
    id: str
    key: str
    label: str
    params: dict[str, Any] = field(default_factory=dict)
    status: str = "queued"  # queued | running | ok | error | cancelled
    error: str = ""
    result: dict = field(default_factory=dict)
    source: str = "painel"
    callback_url: str = ""
    queued_at: float = field(default_factory=time.time)
    finished_at: float | None = None

    def to_dict(self) -> dict:
        d = asdict(self)
        d["params"] = {k: v for k, v in self.params.items() if "senha" not in k.lower() and "token" not in k.lower()}
        d["callback_url"] = bool(self.callback_url)
        return d


class JobContext:
    def __init__(self, runner: "JobRunner", record: JobRecord):
        self._runner, self.record = runner, record

    def cancelled(self) -> bool:
        return self._runner._cancel.is_set()

    @property
    def params(self) -> dict:
        return self.record.params


class JobRunner:
    def __init__(self, registry: dict[str, JobSpec], on_finish: Callable[[JobRecord], None] | None = None):
        self.registry = registry
        self.on_finish = on_finish
        self.history: deque[JobRecord] = deque(maxlen=50)
        self.current: JobRecord | None = None
        self._queue: queue.Queue[JobRecord | None] = queue.Queue()
        self._cancel = threading.Event()
        self._lock = threading.RLock()
        self._idle = threading.Event()
        self._idle.set()
        self._thread = threading.Thread(target=self._loop, name="runner", daemon=True)
        self._thread.start()

    @property
    def busy(self) -> bool:
        with self._lock:
            return self.current is not None or not self._queue.empty()

    def submit(self, key: str, params: dict | None = None, *, queue_if_busy=False, callback_url="", source="painel") -> JobRecord:
        spec = self.registry.get(key)
        if spec is None:
            raise UnknownJob(key)
        params = dict(params or {})
        spec.validate(params)
        with self._lock:
            if self.busy and not queue_if_busy:
                raise RunnerBusy("Já existe uma execução em andamento.")
            rec = JobRecord(id=uuid.uuid4().hex[:12], key=key, label=spec.label, params=params,
                            source=source, callback_url=callback_url)
            self.history.appendleft(rec)
            self._idle.clear()
            self._queue.put(rec)
        return rec

    def cancel(self) -> bool:
        with self._lock:
            if self.current is None:
                return False
            self._cancel.set()
            return True

    def wait_idle(self, timeout: float = 5) -> bool:
        return self._idle.wait(timeout)

    def stop(self) -> None:
        self._queue.put(None)
        self._thread.join(timeout=5)

    def snapshot(self) -> dict:
        with self._lock:
            return {
                "busy": self.busy,
                "current": self.current.to_dict() if self.current else None,
                "queued": [r.to_dict() for r in self.history if r.status == "queued" and r is not self.current],
                "history": [r.to_dict() for r in list(self.history)[:20]],
            }

    def _loop(self) -> None:
        while True:
            rec = self._queue.get()
            if rec is None:
                return
            with self._lock:
                self.current = rec
                rec.status = "running"
                self._cancel.clear()
            try:
                rec.result = self.registry[rec.key].fn(JobContext(self, rec)) or {}
                rec.status = "cancelled" if self._cancel.is_set() else "ok"
            except Exception as e:  # noqa: BLE001 - o runner não pode morrer por causa de um job
                rec.status, rec.error = "error", f"{type(e).__name__}: {e}"
            finally:
                rec.finished_at = time.time()
                with self._lock:
                    self.current = None
                    if self._queue.empty():
                        self._idle.set()
                if self.on_finish:
                    try:
                        self.on_finish(rec)
                    except Exception:  # noqa: BLE001 - falha no callback não derruba o runner
                        pass
