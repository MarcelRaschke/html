"""Referenz der App-Pipeline in numpy (dieselben Schritte wie stem-worker.js): STFT, ONNX-Kern, ISTFT, Segmente."""
import math
import numpy as np

NFFT, HOP, SEG, SR = 4096, 1024, 343980, 44100
PAD = HOP // 2 * 3
WIN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(NFFT) / NFFT)).astype(np.float64)  # periodisches Hann wie torch


def reflect_pad(x, left, right):
    return np.pad(x, [(0, 0)] * (x.ndim - 1) + [(left, right)], mode='reflect')


def spec(x):
    """HTDemucs._spec: x (C, L) -> komplex (C, 2048, ceil(L/HOP))."""
    L = x.shape[-1]
    le = math.ceil(L / HOP)
    x = reflect_pad(x, PAD, PAD + le * HOP - L)
    x = reflect_pad(x, NFFT // 2, NFFT // 2)  # center=True
    n = 1 + (x.shape[-1] - NFFT) // HOP
    idx = np.arange(NFFT)[None, :] + HOP * np.arange(n)[:, None]
    fr = x[..., idx] * WIN  # (C, n, NFFT)
    z = np.fft.rfft(fr, axis=-1) / math.sqrt(NFFT)  # normalized=True
    z = np.swapaxes(z, -1, -2)[..., :-1, :]  # (C, 2048, n)
    return z[..., 2:2 + le]


def ispec(z, length):
    """HTDemucs._ispec: komplex (..., 2048, T) -> (..., length)."""
    z = np.concatenate([z, np.zeros(z.shape[:-2] + (1, z.shape[-1]), z.dtype)], axis=-2)
    z = np.pad(z, [(0, 0)] * (z.ndim - 1) + [(2, 2)])
    le = HOP * math.ceil(length / HOP) + 2 * PAD
    n = z.shape[-1]
    fr = np.fft.irfft(np.swapaxes(z, -1, -2), n=NFFT, axis=-1) * math.sqrt(NFFT)  # (..., n, NFFT)
    fr = fr * WIN
    total = NFFT + HOP * (n - 1)
    out = np.zeros(z.shape[:-2] + (total,))
    env = np.zeros(total)
    for t in range(n):
        out[..., t * HOP:t * HOP + NFFT] += fr[..., t, :]
        env[t * HOP:t * HOP + NFFT] += WIN ** 2
    out = out / np.where(env > 1e-11, env, 1.0)
    out = out[..., NFFT // 2:]  # center
    if out.shape[-1] < le:
        out = np.pad(out, [(0, 0)] * (out.ndim - 1) + [(0, le - out.shape[-1])])
    out = out[..., :le]
    return out[..., PAD:PAD + length]


def to_cac(z):
    """komplex (C, F, T) -> (2C, F, T): [c0.re, c0.im, c1.re, c1.im]."""
    C, F, T = z.shape
    return np.stack([z.real, z.imag], axis=1).reshape(C * 2, F, T)


def from_cac(m):
    """(S, 2C, F, T) -> komplex (S, C, F, T)."""
    S, C2, F, T = m.shape
    m = m.reshape(S, C2 // 2, 2, F, T)
    return m[:, :, 0] + 1j * m[:, :, 1]


def run_segment(sess, mix):
    """Ein Segment der Laenge SEG: (2, SEG) -> (4, 2, SEG)."""
    z = spec(mix)
    cac = to_cac(z)[None].astype(np.float32)
    spec_out, wave_out = sess.run(None, {'mix': mix[None].astype(np.float32), 'spec': cac})
    zout = from_cac(spec_out[0].astype(np.float64))
    x = ispec(zout, SEG)
    return x + wave_out[0]


def separate(sess, mix, overlap=0.25):
    """Wie demucs.separate mit shifts=0, split=True: (2, L) -> (4, 2, L)."""
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std()
    mix = (mix - mean) / (1e-8 + std) if std > 0 else mix - mean
    L = mix.shape[-1]
    stride = int((1 - overlap) * SEG)
    weight = np.concatenate([np.arange(1, SEG // 2 + 1), np.arange(SEG - SEG // 2, 0, -1)]).astype(np.float64)
    weight /= weight.max()
    out = np.zeros((4, 2, L))
    sw = np.zeros(L)
    for off in range(0, L, stride):
        clen = min(L - off, SEG)
        delta = SEG - clen
        start = off - delta // 2
        cs, ce = max(0, start), min(L, start + SEG)
        chunk = np.pad(mix[:, cs:ce], [(0, 0), (cs - start, start + SEG - ce)])
        y = run_segment(sess, chunk)
        d = SEG - clen
        y = y[..., d // 2: d // 2 + clen]
        out[..., off:off + clen] += weight[:clen] * y
        sw[off:off + clen] += weight[:clen]
    out /= sw
    return out * std + mean if std > 0 else out + mean
