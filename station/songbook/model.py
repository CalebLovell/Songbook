"""BirdNET+ V3.0 classifier: 3 s of 32 kHz mono audio in, one score per class out."""
from __future__ import annotations

import threading
from collections.abc import Sequence
from pathlib import Path

import numpy as np
from ai_edge_litert.interpreter import Interpreter, OpResolverType

from songbook.labels import load_labels

MODEL_FILE = "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite"
_EPS = 1e-7


class Ranking(Sequence):
    """Every class's (scientific name, score), highest first, backed by numpy arrays: indexing or slicing
    builds only the pairs asked for."""

    def __init__(self, labels: list[str], order: np.ndarray, scores: np.ndarray) -> None:
        self._labels = labels
        self._order = order
        self._scores = scores

    def __len__(self) -> int:
        return len(self._order)

    def __getitem__(self, key):  # type: ignore[override]
        if isinstance(key, slice):
            return [(self._labels[i], float(s)) for i, s in zip(self._order[key], self._scores[key])]
        return self._labels[self._order[key]], float(self._scores[key])


class Classifier:
    """Loaded classifier with its labels; safe to call from several threads."""

    sample_rate = 32000
    chunk_seconds = 3
    human_label = "Homo sapiens"

    def __init__(self, model_dir: Path, threads: int = 3) -> None:
        model_dir = Path(model_dir)
        self.labels: list[str] = [row.sci for row in load_labels(model_dir)]
        self._samples = self.sample_rate * self.chunk_seconds
        # Without the default XNNPACK delegate: about 150 MB less memory, identical scores (a little slower).
        self._interp = Interpreter(model_path=str(model_dir / MODEL_FILE), num_threads=threads,
                                   experimental_op_resolver_type=OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES)
        self._input = self._interp.get_input_details()[0]["index"]
        self._interp.resize_tensor_input(self._input, [1, self._samples])
        self._interp.allocate_tensors()
        outputs = [d for d in self._interp.get_output_details() if d["shape"][-1] == len(self.labels)]
        if len(outputs) != 1:
            raise ValueError(f"expected one output with {len(self.labels)} scores, found {len(outputs)}")
        self._output = outputs[0]["index"]
        self._lock = threading.Lock()

    def scores(self, chunk: np.ndarray) -> np.ndarray:
        """Raw probabilities (0..1) for every class, in label order; short chunks are zero-padded."""
        audio = np.asarray(chunk, dtype=np.float32).reshape(-1)
        if audio.size > self._samples:
            raise ValueError(f"chunk has {audio.size} samples; at most {self._samples} allowed")
        if audio.size < self._samples:
            audio = np.pad(audio, (0, self._samples - audio.size))
        with self._lock:
            self._interp.set_tensor(self._input, audio[np.newaxis, :])
            self._interp.invoke()
            return self._interp.get_tensor(self._output)[0].copy()

    def predict(self, chunk: np.ndarray, sensitivity: float) -> Ranking:
        """(scientific name, sensitivity-adjusted score) for every class, highest first; slice it
        (see `analyzer.keep_needed`) rather than listing all 11,725."""
        p = np.clip(self.scores(chunk).astype(np.float64), _EPS, 1 - _EPS)
        adjusted = 1.0 / (1.0 + np.exp(-(2.0 - sensitivity) * np.log(p / (1.0 - p))))
        order = np.argsort(-adjusted, kind="stable")
        return Ranking(self.labels, order, adjusted[order])
