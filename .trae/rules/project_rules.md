# Prism Shield — AI Agent 项目级开发约束规则（.trae/rules/project_rules.md）

> 本文件用于约束所有参与 **Prism Shield** 开发的 AI Agent（Gemini / TRAE / DSH / Cursor）。编写、修改任何代码或执行终端命令前，必须严格遵守以下规则。

## 1. 架构与依赖红线
- **严格遵循双进程架构**：桌面原生外壳使用 `Tauri 2.0 (Rust)`，前端使用 `React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Zustand`，视觉后端使用 `Python 3.11 + FastAPI + ONNX Runtime + OpenCV + FFmpeg` 作为 Sidecar 子进程运行。
- **严禁引入 PyTorch / TensorFlow / dlib**：全链路视觉推理必须仅依赖 `onnxruntime` 与 `opencv-python`（`YOLO26n.onnx`、`YuNet.onnx`、`SFace.onnx`），确保低内存与快速打包。
- **动态端口与优雅退出**：Sidecar 严禁写死固定端口，必须接收 Tauri 分配的空闲本地端口（仅绑定 `127.0.0.1`，严禁监听 `0.0.0.0`）；主窗口退出时必须保证 Python 子进程彻底终止，不得遗留僵尸进程。

## 2. 跨平台与 x86_64 黑苹果特化约束
- **ONNX Execution Provider 探测**：在 `engine/config.py` 中，若运行环境为 `Darwin` 且架构为 `x86_64`（黑苹果），**强制仅使用 `CPUExecutionProvider`**，严禁启用 CoreML 防止崩溃；Windows 优先 `DmlExecutionProvider` 并自动回退 CPU；Linux 优先 `CUDAExecutionProvider` 并自动回退 CPU。
- **系统级动作严格隔离**：窗口枚举、切屏置顶、一键静音、暂停媒体、系统锁屏等原生操作必须按平台拆分至 `src-tauri/src/os_actions/macos.rs`、`windows.rs`、`linux.rs`，并通过 `#[cfg(target_os = "...")]` 条件编译隔离，严禁在跨平台公共逻辑中混写单平台 shell 命令。
- **虚拟摄像头容错**：调用 `pyvirtualcam` 时，若目标机器未安装 OBS Virtual Camera（macOS/Windows）或 `v4l2loopback`（Linux），必须捕获异常并返回结构化错误提示，严禁导致 Sidecar 崩溃。
- **路径与编码规范**：全项目代码与路径严禁硬编码个人绝对路径，用户数据（SQLite、头像、抓拍图）统一使用系统标准应用数据目录；所有文本读写与 CSV 导出默认采用 `UTF-8`（CSV 使用 `UTF-8-SIG` 防止 Excel 中文乱码）。

## 3. Apple HIG 视觉与交互红线
- **严格对标 macOS 原生设计语言**：必须采用左侧半透明磨砂侧边栏 + 右侧大圆角卡片（`rounded-2xl`）+ 1px 细腻描边布局，完整支持跟随系统自动切换浅色/深色模式。
- **禁用原生丑陋弹窗**：严禁使用浏览器原生 `window.alert()`、`window.confirm()` 或未美化的原生 `<select>`，所有确认弹窗、开关、分段控制器必须使用自定义 Apple 风格组件并配 Framer Motion 弹簧动效（`stiffness: 380, damping: 30`）。
- **数据展示防抖动**：所有实时 FPS、CPU 占用、人数、相似度与时间戳必须应用 `tabular-nums` 等宽数字样式。

## 4. 视觉引擎、防偷窥与隐私合规红线
- **动态自适应抽帧**：静止无人态维持 `2~3 FPS` 低功耗检测，检测到画面运动或人数 >= 1 自动提速至 `15~20 FPS`，禁止全天候满载死循环空转。
- **防偷窥状态机约束**：
  - 普通陌生人必须满足**最小面积占比过滤**（忽略远景路人）与**连续 3 帧防抖**才触发避险；高危黑名单（`blacklist`）允许 1 帧直通拦截。
  - 必须维护 `shield_locked` 状态锁防止重复切屏鬼畜；**严禁在陌生人离开后自动切回原窗口（防“回马枪”）**，只能变绿托盘提示并由全局快捷键手动恢复。
- **视频脱敏约束**：追踪器必须保留至少 5 帧漏检惯性缓冲与 `15%` 框体外扩防露脸；离线视频导出必须通过 FFmpeg 将原视频音轨无损合并回成品（`-map 1:a:0?` 兼容无声视频）。
- **本地隐私保护**：所有抓拍图片、特征向量与日志仅存本地 SQLite 与本地加密/私有目录，严禁上传任何第三方网络服务；必须保留 10 秒防刷屏冷却与“24 小时自动焚毁抓拍图”机制。

## 5. 代码质量与 Agent 协作纪律
- **零占位符原则**：严禁在业务代码中留下 `TODO`、`pass`、`NotImplementedError` 或假数据 Mock，所有接口与页面必须完整接通真实后端。
- **强类型与清晰结构**：Python 代码必须包含完整类型注解（Type Hints）与 Pydantic 请求/响应模型；TypeScript 严禁滥用 `any`。
- **高危操作确认**：执行删除目录/文件、重装依赖或修改系统权限配置前，必须先列出变更清单并等待人工确认。
- **分阶段自测闭环**：每完成一个模块，必须立即运行对应的检查或测试命令（`pytest`、`cargo check`、`npm run build`），确认零报错后再推进下一阶段。
