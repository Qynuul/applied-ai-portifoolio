"""FlowCraft · verificação humana remota (versão sanitizada, sem navegador).

Quando um portal mostra um desafio "confirme que é humano" que não libera sozinho,
o robô NÃO tenta resolver. Ele:

1. abre uma sessão com token de uso único e prazo de validade;
2. manda o link ao operador (WhatsApp); a página mostra a tela do navegador do robô;
3. o toque do operador vira um clique no mesmo ponto (coordenadas relativas 0..1);
4. quando o desafio some, a sessão é encerrada e o link para de funcionar.

A web só ENFILEIRA cliques; quem os executa é a thread do runner (``drain``),
porque o Playwright só pode ser usado na thread que abriu o navegador.
"""

from __future__ import annotations

import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass, field


@dataclass
class Session:
    token: str
    label: str
    expires_at: float
    viewport: tuple[int, int] = (1366, 900)
    clicks: deque = field(default_factory=lambda: deque(maxlen=10))
    status: str = "pending"  # pending | ok | timeout | cancelled


class HumanCheck:
    def __init__(self, clock=time.time) -> None:
        self._lock = threading.Lock()
        self._s: Session | None = None
        self._clock = clock

    def start(self, label: str, minutes: float, viewport=(1366, 900)) -> Session:
        s = Session(token=secrets.token_urlsafe(24), label=label,
                    expires_at=self._clock() + minutes * 60, viewport=viewport)
        with self._lock:
            self._s = s
        return s

    def _valid(self, token: str) -> Session | None:
        s = self._s
        if not s or not secrets.compare_digest(s.token, token):
            return None
        if s.status != "pending":
            return None
        if self._clock() > s.expires_at:
            s.status = "timeout"
            return None
        return s

    def get(self, token: str) -> Session | None:
        with self._lock:
            return self._valid(token)

    def click(self, token: str, x: float, y: float) -> bool:
        """Chamado pela web. Só aceita clique do token certo, dentro do prazo e dentro da tela."""
        if not (0.0 <= x <= 1.0 and 0.0 <= y <= 1.0):
            return False
        with self._lock:
            s = self._valid(token)
            if not s:
                return False
            s.clicks.append((x, y))
            return True

    def drain(self) -> list[tuple[int, int]]:
        """Chamado pela thread do runner: devolve os cliques em pixels para executar no navegador."""
        with self._lock:
            s = self._s
            if not s:
                return []
            out = []
            while s.clicks:
                x, y = s.clicks.popleft()
                out.append((round(x * s.viewport[0]), round(y * s.viewport[1])))
            return out

    def finish(self, status: str = "ok") -> None:
        with self._lock:
            if self._s:
                self._s.status = status
