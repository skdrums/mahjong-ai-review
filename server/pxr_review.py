# pxr-mahjong(https://github.com/ShintaroMinami/pxr-mahjong)に半荘の判断の局面をぜんぶ聞いて、
# 局面ごとの「選べる手ぜんぶの確率」を返す。server/pxr.ts が、pxr-mahjong を入れた Python(engines/pxr/venv)で動かす。
#   入力(標準入力の JSON): {"kyokus": [[局の mjai イベント(start_kyoku から。全員の手が見える形)]], "device": "cpu" など(無くてもよい)}
#   出力(標準出力。"@@" で始まる行だけが答え):
#     @@{"progress": 済んだ局面の数, "total": 全部の数}
#     @@{"result": {"model": 重みの名前, "device": ..., "decisions": [{"kyoku", "at", "seat", "options": [{"move", "p"}]}],
#                   "errors": [{"kyoku", "error"}]}}
#   at は、その判断をする局面までに進んだイベントの数 - 1(start_kyoku が 0)。
# 局面は yamawake の牌譜再生(天鳳ルール)で作る。再生できない局は errors に入れ、再生できた所までを聞く。
# pxr のプレイヤーは局面ごとに別の対局として呼ぶ(その席から見えるイベントを局の頭から渡す)ので、前の答えに引きずられない。
import json
import sys
from pathlib import Path

import numpy as np
import riichienv as rv
import torch
from pxr_mahjong.game.replay import move_index
from pxr_mahjong.paths import default_model
from pxr_mahjong.play.engine import batch_tensors
from pxr_mahjong.play.player import PxrPlayer
from yamawake import replay_decisions

BATCH = 128  # 一度に聞く局面の数(PxrPlayer の持てる対局の数 256 より小さく)


def emit(obj: dict) -> None:
    sys.stdout.write("@@" + json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class Probs(PxrPlayer):
    """選んだ手ではなく、合法手ぜんぶの確率(121 通りの手の並び)を返すプレイヤー。"""

    def probs(self, turns: list) -> list:
        """turns: (対局の番号, 席, Observation, その席から見えるイベントの行)。局面ごとに確率の配列。選ぶ余地の無い局面は None"""
        acts = [obs.legal_actions() for _, _, obs, _ in turns]
        for (g, s, obs, lines), a in zip(turns, acts):
            self.seats.add(g, s, lines, a, obs.drawn_tile)
        out: list = [None] * len(turns)
        with torch.no_grad():
            while (n := self.seats.collect(self.buf)) is not None:
                x = batch_tensors(self.buf, n)
                logits = self.run(self.run.stage(x, self.mirror)).float().cpu()
                p = torch.softmax(logits.masked_fill(~x["legal"].bool().cpu(), float("-inf")), -1).numpy()
                for row, (i, _) in enumerate(self.seats.apply(np.ascontiguousarray(p.argmax(1)))):
                    out[i] = p[row]
        return out


def main() -> None:
    req = json.load(sys.stdin)
    kyokus = req["kyokus"]
    replayed = replay_decisions(kyokus, on_error="partial")
    errors = [{"kyoku": ki, "error": str(k["error"])} for ki, k in enumerate(replayed) if k.get("error")]
    todo = [(ki, d) for ki, k in enumerate(replayed) for d in k.get("decisions", []) if len(d["legal"]) > 1]
    weights = req.get("weights") or default_model()
    player = Probs("pxr", ckpt=weights, device=req.get("device") or None)
    decisions = []
    emit({"progress": 0, "total": len(todo)})
    for start in range(0, len(todo), BATCH):
        part = todo[start:start + BATCH]
        turns = []
        for g, (_, d) in enumerate(part):
            lines = [json.dumps({"type": "start_game", "id": d["seat"]})] + [json.dumps(e) for e in d["seat_events"]]
            turns.append((g, d["seat"], rv.Observation.deserialize_from_base64(d["obs"]), lines))
        for (ki, d), p in zip(part, player.probs(turns)):
            if p is None:
                continue
            react = d["kind"] == "react"
            seen: set = set()
            options = []
            for m in d["legal"]:
                i = move_index(m, react)
                if i in seen:  # 同じ手(手出しとツモ切りなど)は 1 つにまとめる
                    continue
                seen.add(i)
                options.append({"move": m, "p": float(p[i])})
            decisions.append({"kyoku": ki, "at": len(d["seat_events"]) - 1, "seat": d["seat"], "options": options})
        for g in range(len(part)):
            player.end_game(g)
        emit({"progress": start + len(part), "total": len(todo)})
    name = Path(str(weights)).stem if str(weights).endswith((".pt", ".pth")) else str(weights)
    emit({"result": {"model": name, "device": player.describe()["device"], "decisions": decisions, "errors": errors}})


if __name__ == "__main__":
    main()
