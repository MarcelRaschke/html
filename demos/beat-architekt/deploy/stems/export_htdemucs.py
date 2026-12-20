"""Phase 52: HTDemucs (Meta, MIT) nach ONNX exportieren, ohne STFT im Graphen.

Die komplexe STFT/ISTFT laesst sich nicht nach ONNX exportieren; sie laeuft in der App (JavaScript).
Der Graph erhaelt das Mischsignal und dessen Spektrogramm (complex-as-channels) und liefert die
Frequenzzweig-Ausgabe (Spektrogramm je Stem, complex-as-channels) und die Zeitzweig-Ausgabe.
Die Gewichte bleiben fp16 wie im Checkpoint; gerechnet wird in fp32 (Cast im Graphen).
"""
import argparse, hashlib, json, math, os, sys

import numpy as np
import onnx
import torch
from einops import rearrange
from onnx import helper, numpy_helper, TensorProto

CKPT_SHA256 = '8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4'
CKPT_URL = 'https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th'
# Ergebnis mit den Versionen aus requirements.txt (bitgleich reproduzierbar)
ONNX_SHA256 = '37b1cae2aa02467360b4d0938d6e83a4fd0a5c533d0f885a8409ca3ca8220e01'


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def load_model(path):
    got = sha256(path)
    if got != CKPT_SHA256:
        sys.exit(f'Checkpoint {path}: SHA-256 {got}, erwartet {CKPT_SHA256}')
    from demucs.states import set_state
    pkg = torch.load(path, map_location='cpu', weights_only=False)
    m = pkg['klass'](*pkg['args'], **pkg['kwargs'])
    set_state(m, pkg['state'])
    return m.eval()


class Core(torch.nn.Module):
    """HTDemucs.forward ohne _spec/_ispec (siehe demucs/htdemucs.py, Version 4.0.1)."""

    def __init__(self, m):
        super().__init__()
        self.m = m

    def forward(self, mix, mag):
        m = self.m
        B, C, Fq, T = mag.shape
        x = mag
        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = x.std(dim=(1, 2, 3), keepdim=True)
        x = (x - mean) / (1e-5 + std)
        xt = mix
        meant = xt.mean(dim=(1, 2), keepdim=True)
        stdt = xt.std(dim=(1, 2), keepdim=True)
        xt = (xt - meant) / (1e-5 + stdt)
        saved, saved_t, lengths, lengths_t = [], [], [], []
        for idx, encode in enumerate(m.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(m.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = m.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and m.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + m.freq_emb_scale * emb
            saved.append(x)
        if m.crosstransformer:
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = rearrange(x, 'b c f t-> b c (f t)')
                x = m.channel_upsampler(x)
                x = rearrange(x, 'b c (f t)-> b c f t', f=f)
                xt = m.channel_upsampler_t(xt)
            x, xt = m.crosstransformer(x, xt)
            if m.bottom_channels:
                x = rearrange(x, 'b c f t-> b c (f t)')
                x = m.channel_downsampler(x)
                x = rearrange(x, 'b c (f t)-> b c f t', f=f)
                xt = m.channel_downsampler_t(xt)
        for idx, decode in enumerate(m.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))
            offset = m.depth - len(m.tdecoder)
            if idx >= offset:
                tdec = m.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip, length_t)
        S = len(m.sources)
        x = x.view(B, S, -1, Fq, T)
        x = x * std[:, None] + mean[:, None]
        L = mix.shape[-1]
        xt = xt.view(B, S, -1, L)
        xt = xt * stdt[:, None] + meant[:, None]
        return x, xt


def fp16_weights(src, dst, min_elems=1024):
    """Grosse fp32-Initializer als fp16 speichern, Cast nach fp32 im Graphen (gerechnet wird weiter in fp32)."""
    model = onnx.load(src)
    g = model.graph
    new_inits, casts, stats = [], [], {'fp16': 0, 'kept': 0, 'exact': 0, 'maxrel': 0.0}
    for init in g.initializer:
        arr = numpy_helper.to_array(init)
        if init.data_type == TensorProto.FLOAT and arr.size >= min_elems:
            h = arr.astype(np.float16)
            back = h.astype(np.float32)
            if np.array_equal(back, arr): stats['exact'] += 1
            denom = np.abs(arr).max() or 1.0
            stats['maxrel'] = max(stats['maxrel'], float(np.abs(back - arr).max() / denom))
            name16 = init.name + '__fp16'
            new_inits.append(numpy_helper.from_array(h, name16))
            casts.append(helper.make_node('Cast', [name16], [init.name], to=TensorProto.FLOAT, name=init.name + '__cast'))
            stats['fp16'] += 1
        else:
            new_inits.append(init); stats['kept'] += 1
    del g.initializer[:]
    g.initializer.extend(new_inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(casts + nodes)
    onnx.checker.check_model(model)
    onnx.save(model, dst)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--checkpoint', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--opset', type=int, default=17)
    a = ap.parse_args()
    torch.backends.mha.set_fastpath_enabled(False)  # sonst aten::_native_multi_head_attention, nicht exportierbar
    m = load_model(a.checkpoint)
    m.float()
    L = int(m.segment * m.samplerate)
    hl = m.hop_length
    T = int(math.ceil(L / hl))
    Fq = m.nfft // 2
    core = Core(m).eval()
    mix = torch.zeros(1, m.audio_channels, L)
    mag = torch.zeros(1, m.audio_channels * 2, Fq, T)
    tmp = a.out + '.fp32.onnx'
    with torch.no_grad():
        torch.onnx.export(core, (mix, mag), tmp, input_names=['mix', 'spec'], output_names=['spec_out', 'wave_out'],
                          opset_version=a.opset, dynamo=False, do_constant_folding=True)
    stats = fp16_weights(tmp, a.out)
    os.remove(tmp)
    digest = sha256(a.out)
    info = {'file': os.path.basename(a.out), 'sha256': digest, 'bytes': os.path.getsize(a.out), 'segment_samples': L,
            'frames': T, 'bins': Fq, 'sources': m.sources, 'nfft': m.nfft, 'hop': hl, 'fp16_weights': stats}
    print(json.dumps(info, indent=2))
    if digest != ONNX_SHA256:
        print(f'Hinweis: SHA-256 weicht vom Referenzexport ab ({ONNX_SHA256}); andere Paketversionen? '
              'Die App prueft die SHA-256 aus index.html.', file=sys.stderr)


if __name__ == '__main__':
    main()
