<div align="center">

<img src="src/assets/prism-bot.png" width="128" height="128" alt="Lumi Mascot" style="border-radius: 28px;" />

# Lumi

**完全离线、轻量可爱的跨平台 AI 视觉隐私守护助手**

采用 **Obsidian Prism** 光学极简设计 · **Tauri 2.0 (Rust) + React 19 + Python ONNX Sidecar**

所有画面检测与人像比对 100% 在本地完成，帧数据零上传。

</div>

---

## 下载安装（6 大平台全覆盖）

每次推送 `v*` 标签后，GitHub Actions 会自动构建并发布以下原生安装包：

| 操作系统 | 芯片架构 | 安装包格式 |
| --- | --- | --- |
| **macOS** | **Apple Silicon (M1/M2/M3/M4, ARM64)** | `.dmg` |
| **macOS** | **Intel (x86_64)** | `.dmg` |
| **Windows** | **x64 (AMD64)** | `.exe` (NSIS) / `.msi` |
| **Windows** | **ARM64** | `.exe` (NSIS) / `.msi` |
| **Linux** | **x64 (x86_64)** | `.deb` / `.AppImage` |
| **Linux** | **ARM64 (aarch64)** | `.deb` / `.AppImage` |

> 前往仓库 **Releases** 页面下载对应架构安装包即可。

---

## 核心功能

1. **防偷窥护盾 & 智能老板键**
   - 自适应动态抽帧（无人低功耗待机，有人实时追踪），支持前景机主在座豁免（低头看手机 / 露半脸不误报）与路人横向经过忽略。
   - 三级响应策略：**L1 边缘光晕提醒** → **L2 自动静音 + 暂停播放 + 置顶目标工作软件** → **L3 全屏伪装遮罩或系统锁屏**。
   - 防“回马枪”手动恢复：陌生人离开后绝不自动切回原窗口，仅通过全局快捷键或托盘手动解除。
2. **脱敏工作台**
   - **虚拟摄像头实时打码**：熟人保持清晰，陌生人自动施加高斯模糊 / 像素马赛克 / 趣味贴纸（注：Windows ARM64 暂不内置 `pyvirtualcam` 轮子，其余功能完整可用）。
   - **离线视频批处理**：拖拽 `.mp4 / .mov`，自动逐帧识别并保留原视频音轨。
3. **人像库与安全记录**
   - 实时镜面环形引导多角度录入，支持白名单与黑名单秒级拦截。
   - 抓拍缩略图默认模糊防社死，悬停预览、点击弹出大图 Lightbox，支持单条删除、24 小时自动焚毁与 CSV 导出。
4. **Obsidian Prism 光学界面**
   - 默认 **水晶白** 主题，支持 **跟随系统** / 水晶白 / 暖雪白 / 黑曜石 / 暖炭黑 5 档外观与 4 种光学色泽自由切换。

---

## 本地开发

```bash
# 1. 安装前端依赖
npm install

# 2. 创建 Python 3.11 虚拟环境并安装引擎依赖
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python -r engine/requirements.txt

# 3. 下载并校验 ONNX 模型
.venv/bin/python scripts/download_models.py

# 4. 运行测试与构建
.venv/bin/pytest -v
npm run build
cd src-tauri && cargo check && cargo test && cd ..

# 5. 启动桌面应用
npm run tauri dev
```

---

## 跨平台权限与提示

- **macOS**：首次启动后请在 **系统设置 → 隐私与安全性** 中授权 **摄像头**（本地防偷窥监测）与 **辅助功能**（可选）。窗口切换基于系统 LaunchServices，支持跨桌面空间与最小化窗口唤起。
- **Windows**：如使用虚拟摄像头，请安装 [OBS Studio](https://obsproject.com/) 并启用一次“虚拟摄像机”。
- **Linux**：建议安装 `ffmpeg wmctrl playerctl pulseaudio-utils v4l2loopback-dkms`。

---

## 开源协议

基于 [MIT License](./LICENSE) 开源。
