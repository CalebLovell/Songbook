"""BirdNET+ V3.0 classifier: 3 s of 32 kHz mono audio in, one score per class out."""
from __future__ import annotations

import threading
from pathlib import Path

import numpy as np
from ai_edge_litert.interpreter import Interpreter

from songbook.labels import load_labels

MODEL_FILE = "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite"
_EPS = 1e-7


class Classifier:
    """Loaded classifier with its labels; safe to call from several threads."""

    sample_rate = 32000
    chunk_seconds = 3
    human_label = "Homo sapiens"

    def __init__(self, model_dir: Path, threads: int = 3) -> None:
        model_dir = Path(model_dir)
        self.labels: list[str] = [row.sci for row in load_labels(model_dir)]
        self._samples = self.sample_rate * self.chunk_seconds
        self._interp = Interpreter(model_path=str(model_dir / MODEL_FILE), num_threads=threads)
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

    def predict(self, chunk: np.ndarray, sensitivity: float) -> list[tuple[str, float]]:
        """(scientific name, sensitivity-adjusted score) for every class, highest first."""
        p = np.clip(self.scores(chunk).astype(np.float64), _EPS, 1 - _EPS)
        adjusted = 1.0 / (1.0 + np.exp(-(2.0 - sensitivity) * np.log(p / (1.0 - p))))
        order = np.argsort(-adjusted, kind="stable")
        return [(self.labels[i], float(adjusted[i])) for i in order]
