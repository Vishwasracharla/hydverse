# Benchmarks

Measured on the owner's laptop with `pnpm bench`, newest first. Target: a steady 30 FPS, with 95% of frames within 50 ms.

| Finished (UTC) | Build | Quality | Drawn at | Length | Median FPS | 95% of frames within | Slowest frame | Over 100 ms | Most triangles | Most draw calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-26 21:04 | bfec44d-dirty | medium | 1280x573 | 30 s | 60 | 33 ms | 67 ms | 0 | 4,300,742 | 629 |
| 2026-12-26 19:52 | 4f9135d-dirty | high | 1366x612 | 30 s | 60 | 33 ms | 100 ms | 0 | 5,849,364 | 1000 |
| 2026-12-26 19:51 | 4f9135d-dirty | high | 1366x612 | 30 s | 60 | 33 ms | 167 ms | 1 | 5,902,731 | 999 |
| 2026-12-26 19:50 | 4f9135d | medium | 1280x573 | 30 s | 60 | 33 ms | 34 ms | 0 | 4,326,908 | 858 |
| 2026-12-26 19:49 | 4f9135d | high | 1366x612 | 30 s | 51 | 83 ms | 200 ms | 17 | 7,846,213 | 1160 |
| 2026-12-26 19:48 | 4f9135d | low | 960x430 | 30 s | 60 | 17 ms | 17 ms | 0 | 2,446,163 | 522 |
| 2026-12-26 19:47 | 4f9135d | medium | 1280x573 | 90 s | 60 | 17 ms | 100 ms | 1 | 4,523,336 | 699 |
| 2026-12-26 19:32 | cc016a0-dirty | medium | 1280x573 | 30 s | 60 | 33 ms | 50 ms | 0 | 5,172,250 | 776 |
| 2026-12-26 19:04 | 7469c4c | medium | 1280x573 | 30 s | 60 | 33 ms | 100 ms | 0 | 4,491,128 | 793 |
| 2026-12-26 18:06 | d02fb81-dirty | high | 1366x612 | 30 s | 60 | 33 ms | 83 ms | 0 | 7,249,203 | 606 |
| 2026-12-26 18:05 | d02fb81-dirty | low | 960x430 | 30 s | 60 | 17 ms | 50 ms | 0 | 3,510,487 | 384 |
| 2026-12-26 18:04 | d02fb81-dirty | medium | 1280x573 | 90 s | 60 | 17 ms | 67 ms | 0 | 4,875,215 | 496 |
| 2026-12-26 16:52 | 647a85e-dirty | medium | 1280x573 | 45 s | 60 | 17 ms | 407 ms | 7 | 4,899,328 | 496 |
| 2026-12-26 16:50 | 647a85e-dirty | high | 1366x612 | 45 s | 60 | 50 ms | 133 ms | 4 | 7,003,386 | 642 |
| 2026-12-26 16:49 | 647a85e-dirty | high | 1366x612 | 45 s | 60 | 83 ms | 10082 ms | 24 | 6,939,465 | 635 |
| 2026-12-26 16:46 | 647a85e-dirty | high | 1366x612 | 45 s | 60 | 83 ms | 10782 ms | 30 | 6,937,883 | 635 |
| 2026-12-26 16:30 | 647a85e-dirty | high | 1366x612 | 45 s | 60 | 50 ms | 117 ms | 2 | 6,947,102 | 643 |
| 2026-12-26 16:29 | 647a85e-dirty | low | 960x430 | 45 s | 60 | 17 ms | 100 ms | 0 | 3,451,436 | 385 |
| 2026-12-26 16:28 | 647a85e-dirty | medium | 1280x573 | 90 s | 60 | 17 ms | 150 ms | 1 | 4,899,698 | 496 |
| 2026-12-26 15:18 | bb4fcf2 | high | 1366x612 | 45 s | 60 | 33 ms | 117 ms | 2 | 7,001,413 | 643 |
| 2026-12-26 15:17 | bb4fcf2 | low | 960x430 | 45 s | 60 | 17 ms | 100 ms | 1 | 3,500,227 | 386 |
| 2026-12-26 15:16 | bb4fcf2 | medium | 1280x573 | 90 s | 60 | 17 ms | 150 ms | 1 | 4,962,796 | 501 |
| 2026-12-26 12:20 | 6bfef40 | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 19 ms | 0 | 81,325 | 98 |
| 2026-12-26 11:08 | 48e0ad9-dirty | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 20 ms | 0 | 32,573 | 109 |
| 2026-12-26 10:31 | 0dee850 | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 17 ms | 0 | 36,807 | 97 |
| 2026-12-26 09:51 | de43a27 | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 23 ms | 0 | 36,807 | 97 |
| 2026-12-26 08:59 | 6eaf16c | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 17 ms | 0 | 36,807 | 97 |
| 2026-12-26 07:46 | 8225f09 | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 19 ms | 0 | 36,807 | 97 |
| 2026-12-26 07:19 | ec8fa85 | before the overhaul | 1280x573 | 90 s | 60 | 17 ms | 19 ms | 0 | 34,438 | 97 |

Machine: 11th Gen Intel(R) Core(TM) i5-1135G7 @ 2.40GHz, 31 GB, Intel Iris Xe, Chrome 154.0.8037.97. The display limits results to 60 FPS. Adaptive resolution was on, so sharpness can drop briefly when the scene is heavy. Not tested: battery power, other browsers, long sessions.
