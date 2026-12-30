#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "Pocket Groove · Mac 本地版"
echo "首次运行会从 PyPI、GitHub 和模型官方地址下载模型及依赖。"
if [[ "$(uname -m)" != "arm64" ]]; then
  echo "提示：本启动器以 Apple Silicon 的原生 arm64 终端为目标。请不要使用 Rosetta。"
fi
PYTHON=""
for p in python3.11 python3.12 python3; do
  if command -v "$p" >/dev/null && "$p" -c 'import sys,platform; assert (3,11)<=sys.version_info[:2]<=(3,12); assert platform.machine()=="arm64"' 2>/dev/null; then
    PYTHON="$p"; break
  fi
done
if [[ -z "$PYTHON" ]] || ! command -v ffmpeg >/dev/null || ! command -v git >/dev/null; then
  echo "需要原生 arm64 Python 3.11/3.12、FFmpeg 和 Git。"
  echo "若已经安装 Homebrew，请在终端执行："
  echo "  brew install python@3.11 ffmpeg git"
  echo "安装后重新双击本启动文件。详细步骤见 README.md。"
  read -r -p "按回车关闭窗口…" || true
  exit 1
fi
if [[ ! -x .venv/bin/python ]]; then
  "$PYTHON" -m venv .venv
fi
source .venv/bin/activate
if [[ ! -f .venv/.pocket-groove-ready ]]; then
  echo "下载依赖（第一次需要几分钟，取决于网络）。"
  python -m pip install --upgrade pip setuptools wheel
  python -m pip install -r requirements.txt
  python -m pip check
  python -c 'import torch,torchaudio,demucs,adtof_pytorch,pretty_midi; print("MPS:",torch.backends.mps.is_available())'
  .venv/bin/adtof --help >/dev/null
  touch .venv/.pocket-groove-ready
fi
echo "启动浏览器界面。请保持本窗口开启。"
python server.py
