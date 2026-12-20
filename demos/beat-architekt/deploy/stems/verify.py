"""Phase 52: Abgleich des exportierten ONNX-Modells (mit der App-Pipeline aus stems_ref.py) gegen HTDemucs in PyTorch.

1. Ein Segment: Original-Forward gegen STFT (numpy) + ONNX-Kern + ISTFT (numpy).
2. Eine Datei von 20 s: demucs.apply.apply_model (shifts=0, overlap=0.25) gegen stems_ref.separate.
Abbruch mit Exit 1, wenn die relative Abweichung 1e-3 uebersteigt.
"""
import argparse, sys
import numpy as np
import onnxruntime as ort
import torch

import stems_ref as R
from export_htdemucs import load_model


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--checkpoint', required=True)
    ap.add_argument('--onnx', required=True)
    a = ap.parse_args()
    torch.backends.mha.set_fastpath_enabled(False)
    m = load_model(a.checkpoint).float()
    sess = ort.InferenceSession(a.onnx, providers=['CPUExecutionProvider'])
    rng = np.random.default_rng(1)
    t = np.arange(int(20.3 * R.SR)) / R.SR
    mix = np.stack([0.3 * np.sin(2 * np.pi * 110 * t) + 0.1 * rng.standard_normal(t.size),
                    0.3 * np.sin(2 * np.pi * 220 * t * (1 + 0.01 * np.sin(t))) + 0.1 * rng.standard_normal(t.size)])
    seg = mix[:, :R.SEG]
    with torch.no_grad():
        ref = m(torch.from_numpy(seg[None]).float())[0].numpy()
    rel1 = np.abs(ref - R.run_segment(sess, seg)).max() / np.abs(ref).max()
    from demucs.apply import apply_model
    w = torch.from_numpy(mix).float()
    r = w.mean(0)
    with torch.no_grad():
        o = apply_model(m, ((w - r.mean()) / r.std())[None], shifts=0, split=True, overlap=0.25, progress=False)[0]
    o = (o * r.std() + r.mean()).numpy()
    rel2 = np.abs(o - R.separate(sess, mix)).max() / np.abs(o).max()
    print(f'Segment: relative Abweichung {rel1:.2e}')
    print(f'Datei 20 s: relative Abweichung {rel2:.2e}')
    sys.exit(0 if max(rel1, rel2) < 1e-3 else 1)


if __name__ == '__main__':
    main()
