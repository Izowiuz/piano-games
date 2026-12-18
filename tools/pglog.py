"""Reads a piano games log export (.pglog) for analysis.

    import pglog
    log = pglog.read("piano-games-log-2026-12-18.pglog")
    log.attempts   # numpy structured array, one row per attempt
    log.keys       # numpy structured array, one row per key event
    log.items, log.configs, log.songs   # the dictionaries
    log.plans, log.marks                # version 2: what each item asks, marks
    pglog.song_file(log, hash)          # version 2: the MusicXML text of a song

    attempts, keys = pglog.frames(log)   # pandas DataFrames, with names

The layout is in shared/log.js.
"""

import json
import struct
from dataclasses import dataclass

import numpy as np

MAGIC = b"PGLOG1\n"


@dataclass
class Log:
    header: dict
    attempts: np.ndarray
    keys: np.ndarray
    items: list
    configs: list
    songs: list
    plans: dict
    marks: list


def _dtype(layout):
    return np.dtype([(name, "<" + code) for name, code in layout])


def read(path):
    data = open(path, "rb").read()
    if not data.startswith(MAGIC):
        raise ValueError(f"{path} is not a piano games log")
    at = len(MAGIC)
    (size,) = struct.unpack_from("<I", data, at)
    at += 4
    header = json.loads(data[at:at + size].decode("utf-8"))
    at += size
    adt = _dtype(header["attemptLayout"])
    kdt = _dtype(header["keyLayout"])
    attempts = np.frombuffer(data, adt, header["attempts"], at)
    at += adt.itemsize * header["attempts"]
    keys = np.frombuffer(data, kdt, header["keys"], at)
    return Log(header, attempts, keys, header["items"], header["configs"], header["songs"],
               header.get("plans", {}), header.get("marks", []))


def song_file(log, hash_):
    """The MusicXML text of the song with this hash, or None."""
    import base64
    import gzip
    for s in log.songs:
        if s and s.get("hash") == hash_ and s.get("file"):
            return gzip.decompress(base64.b64decode(s["file"])).decode("utf-8")
    return None


def frames(log):
    """Two pandas DataFrames: attempts (with time, game, item, config,
    ok, status) and keys (with attempt, time, judge, answer, unplayed)."""
    import pandas as pd

    h = log.header
    epoch = pd.Timestamp(h["epoch"])
    games = {v: k for k, v in h["games"].items()}
    status = {v: k for k, v in h["status"].items()}
    judge = {v: k for k, v in h["judge"].items()}

    a = pd.DataFrame(log.attempts)
    a["start"] = epoch + pd.to_timedelta(a.start_s, unit="s") + pd.to_timedelta(a.start_ms, unit="ms")
    a["game"] = a.game.map(games)
    a["ok"] = (a.outcome & 1).astype(bool)
    a["status"] = ((a.outcome >> 1) & 3).map(status)
    a["changed"] = (a.outcome & 8).astype(bool)
    a["item"] = a["item"].map(lambda i: log.items[i])
    a["config"] = a.config.map(lambda i: json.loads(log.configs[i]))
    a = a.drop(columns=["start_s", "start_ms", "outcome"])

    k = pd.DataFrame(log.keys)
    k["attempt"] = np.repeat(np.arange(len(a)), log.attempts["key_count"].astype(np.int64))
    k["time"] = a.start.iloc[k.attempt].to_numpy() + pd.to_timedelta(k.dt, unit="ms").to_numpy()
    k["screen"] = (k.flags & 1).astype(bool)
    k["judge"] = ((k.flags >> 1) & 7).map(judge)
    k["answer"] = (k.flags & 16).astype(bool)
    k["unplayed"] = (k.flags & 32).astype(bool)
    k["control"] = (k.flags & 64).astype(bool)
    k["moment"] = k.moment.where(k.moment != h["noMoment"])
    k = k.drop(columns=["flags"])
    return a, k
