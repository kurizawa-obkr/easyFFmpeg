"""生成 NCM / QMC v1/v2 / KGM / KWM 验收样本。

仅测试用，不参与运行时。算法样本构造器改编自 MusicKey（MIT）
tests/builders.py；需要本地 MusicKey 源码和 pycryptodome。

用法（PowerShell）：
  python scripts/make-unlock-fixtures.py
环境变量：
  MUSICKEY_SOURCE  MusicKey 源码目录（默认 .test-artifacts/music-key）
  UNLOCK_PYDEPS    pycryptodome 安装目录（默认 .test-artifacts/pydeps）
  FIXTURES         测试媒体目录（默认 .test-artifacts）
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(os.environ.get("FIXTURES", ROOT / ".test-artifacts"))
MUSICKEY = Path(os.environ.get("MUSICKEY_SOURCE", FIXTURES / "music-key"))
PYDEPS = Path(os.environ.get("UNLOCK_PYDEPS", FIXTURES / "pydeps"))

if not (MUSICKEY / "tests" / "builders.py").exists():
    raise SystemExit(
        f"找不到 MusicKey 源码：{MUSICKEY}\n"
        "请先获取 https://github.com/Xiaowu-0916/music-key 并设置 MUSICKEY_SOURCE。"
    )
if not (PYDEPS / "Crypto").exists():
    raise SystemExit(
        f"找不到 pycryptodome：{PYDEPS}\n"
        "例如：python -m pip install --target .test-artifacts/pydeps pycryptodome"
    )

sys.path.insert(0, str(MUSICKEY))
sys.path.insert(0, str(PYDEPS))

from tests.builders import (  # noqa: E402
    build_kgm,
    build_kwm,
    build_ncm,
    build_qmc_v1,
    build_qmc_v2,
    load_kgm_pub_key,
    make_ekey_v1,
)

plain_mp3 = FIXTURES / "unlock-plain.mp3"
plain_flac = FIXTURES / "unlock-plain.flac"
cover = FIXTURES / "cover.png"
for required in (plain_mp3, plain_flac, cover):
    if not required.exists():
        raise SystemExit(f"缺少 {required}；先准备 1 秒 MP3/FLAC 与封面样本")

mp3 = plain_mp3.read_bytes()
flac = plain_flac.read_bytes()
cover_bytes = cover.read_bytes()

(FIXTURES / "unlock-tone.ncm").write_bytes(
    build_ncm(
        mp3,
        b"0123456789abcdef",
        meta={
            "format": "mp3",
            "musicName": "Encrypted Tone",
            "artist": [["Test Artist", 1]],
            "album": "Test Album",
        },
        cover=cover_bytes,
    )
)
(FIXTURES / "unlock-tone.qmc0").write_bytes(build_qmc_v1(mp3))
(FIXTURES / "unlock-tone.kgm").write_bytes(build_kgm(mp3, load_kgm_pub_key()))
(FIXTURES / "unlock-tone.kwm").write_bytes(build_kwm(mp3))

master_key = bytes(range(16))
ekey = make_ekey_v1(master_key)
(FIXTURES / "unlock-tone.mflac").write_bytes(build_qmc_v2(flac, master_key, ekey))

# 双后缀样本：KGM 内容 + .kgm.flac 文件名，验证完整后缀与输出基名。
shutil.copyfile(FIXTURES / "unlock-tone.kgm", FIXTURES / "unlock-tone.kgm.flac")

for name in (
    "unlock-tone.ncm",
    "unlock-tone.qmc0",
    "unlock-tone.mflac",
    "unlock-tone.kgm",
    "unlock-tone.kgm.flac",
    "unlock-tone.kwm",
):
    print(name, (FIXTURES / name).stat().st_size)
