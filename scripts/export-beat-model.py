"""Exports the official "Beat This!" small checkpoint to public/models/beat-this-small.onnx.

Only needed to rebuild the model file; the app itself needs no Python.

    python -m venv .venv && . .venv/bin/activate
    pip install --index-url https://download.pytorch.org/whl/cpu torch torchaudio
    pip install beat-this onnx onnxruntime
    python scripts/export-beat-model.py

The checkpoint ("small0", 2.1 M parameters) is downloaded by the beat_this package from
the authors' server (CPJKU, JKU Linz; MIT licence). Input: log-mel spectrogram
[1, frames, 128]; outputs: beat and downbeat logits per frame.
"""
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from beat_this.inference import load_model

OUT = Path(__file__).resolve().parent.parent / "public" / "models" / "beat-this-small.onnx"


class Logits(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, spect):
        out = self.model(spect)
        return out["beat"], out["downbeat"]


def main():
    model = Logits(load_model("small0", "cpu")).eval()
    example = torch.randn(1, 1500, 128)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        (example,),
        str(OUT),
        input_names=["spect"],
        output_names=["beat", "downbeat"],
        dynamic_axes={"spect": {1: "frames"}, "beat": {1: "frames"}, "downbeat": {1: "frames"}},
        opset_version=17,
        dynamo=False,
    )
    # The export must agree with PyTorch for full and short chunks.
    session = ort.InferenceSession(str(OUT), providers=["CPUExecutionProvider"])
    for frames in (1500, 900, 333):
        x = torch.randn(1, frames, 128)
        with torch.inference_mode():
            expected = model(x)
        got = session.run(None, {"spect": x.numpy()})
        worst = max(float(np.abs(g - e.numpy()).max()) for g, e in zip(got, expected))
        assert worst < 1e-4, f"export differs from PyTorch by {worst} at {frames} frames"
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
