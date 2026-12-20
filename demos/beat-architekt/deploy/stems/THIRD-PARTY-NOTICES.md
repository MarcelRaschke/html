# Drittkomponenten der Stem-Trennung (Phase 52)

## HTDemucs (Modellgewichte und Referenzcode)

Quelle: https://github.com/facebookresearch/demucs, Checkpoint `955717e8-8726e21a`. Das ONNX-Modell `htdemucs-955717e8.onnx` ist eine Ableitung dieses Checkpoints (Export ohne STFT, Gewichte als fp16; siehe README.md).

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ONNX Runtime Web 1.31.1

Quelle: https://www.npmjs.com/package/onnxruntime-web (Microsoft), Dateien `ort.webgpu.min.js`, `ort-wasm-simd-threaded.asyncify.mjs` und `ort-wasm-simd-threaded.asyncify.wasm`, unverändert ausgeliefert unter `assets/vendor/onnxruntime-web-1.31.1/`. Kopfzeile der Datei: "ONNX Runtime Web v1.31.1, Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License."

Die WASM-Datei enthält weitere Open-Source-Komponenten. Deren Hinweise führt das Quellprojekt (microsoft/onnxruntime, Datei `ThirdPartyNotices.txt`) auf. Wer die Runtime weitergibt, legt sie bei.

```
MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
