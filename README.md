# EyeCatch

EyeCatch 是一款 Windows 裸眼 3D 动态壁纸工作台，也可以在浏览器里模拟折叠屏和多显示器。移动头部时，画面根据观察位置变化，呈现运动视差。没有摄像头时可以用自动环绕、固定视点或网页指针预览。

![内置星环场景与多屏模拟器](docs/preview.png)

## 快速开始

使用 Node.js 22.18 或更高版本和 pnpm。首次安装依赖后，可以直接预览内置场景。

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

- [双屏工作台](http://127.0.0.1:5173/desktop.html?preview=dual) 模拟一块横屏和一块竖屏，支持取景、跨屏定位和三视图校准。浏览器预览不会改动 Windows 桌面。
- [网页模拟器](http://127.0.0.1:5173/) 支持单屏、双折、三折、网格和自定义拓扑。先移动鼠标观察星环，再试试改变屏幕夹角。

## Windows 工作台 2.2

桌面版需要 Windows 10 或 11 x64、.NET Framework 4.8 和 WebView2 运行时。首次构建时会从 NuGet 下载指定版本的 WebView2 SDK 并校验完整性。

```powershell
pnpm run studio
.\release\EyeCatch\EyeCatch.exe
```

使用 `pnpm run desktop` 可额外生成 `release/EyeCatch-Windows-x64.zip`。如需保留原有目录，可依次运行 `pnpm run build` 和 `node scripts/desktop.mjs --side-by-side --no-zip`，输出到 `release/EyeCatch-2.2`。

| 页签 | 主要功能 |
| --- | --- |
| 场景 | 模型、动作、配套表情、背景、视点与构图 |
| 解算 | Bullet 或轻量解算器、头发与衣物参数、缓存与重算 |
| 渲染 | 材质与光照、渲染方案的导入与保存 |
| 设置 | 画质、帧率、屏幕尺寸、摄像头和壁纸运行选项 |

在预览区选择跨屏延展、分屏取景或单屏显示。使用「屏幕校准」调整显示器的相对位置、倾角和观看距离。点击「应用为壁纸」后，可从托盘唤回控制窗，点击「恢复桌面」返回工作台。

## 素材与隐私

- 角色模型和配套舞蹈由使用者自行提供。桌面版按文件夹管理，分别放入 EXE 旁的 `Assets/Models`、`Assets/Motions`、`Assets/Scenes` 和 `Assets/Presets`。先解压 ZIP，并保留贴图和配套文件的相对路径。
- 摄像头需要手动开启，图像由本机处理。网页多窗口同步会共享眼位和场景状态。只有手动配置 WebSocket 中继后才会连接中继，详情见[会话与校准](docs/web.md#多窗口)。
- 开发时将自备素材放入 `.local/`。此目录以及构建结果、缓存、日志和测试截图均由 Git 忽略。不要把私人文件放到 `public/`，该目录随网页一起分发。打包检查只接受登记的公开资源。
- 内置 VRMA 示例、角色适配说明和第三方来源见[网页模拟器指南](docs/web.md#在本机重新导入-v6)。请遵循各素材作者的使用条款。

## 验证

```powershell
pnpm test
pnpm run build
pnpm run test:browser
```

浏览器测试使用本机 Chrome 或 Playwright Chromium。首次使用时可运行 `pnpm exec playwright install chromium`。需要本地角色或动作的用例会在素材缺失时跳过。测试仅使用模拟摄像头。完整步骤和可选素材清单见[验收指南](docs/verification.md)。

## 项目导航

- [桌面操作与素材目录](docs/wallpaper.md) · [工作台功能树](docs/workbench-tree.md) · [网页模拟器](docs/web.md)
- [投影与设备坐标](docs/coordinates.md) · [拓扑 JSON Schema](docs/topology.schema.json) · [测试与验收](docs/verification.md)
- [Windows 宿主](desktop) · [桌面控制与壁纸](src/desktop) · [投影内核](src/core) · [场景与材质](src/scene) · [眼位跟踪](src/eye) · [多窗口会话](src/session)

运行时使用 [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html) 与 [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js)。本地 [模型文件来源](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) 为 float16 第 1 版，SHA-256 为 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`。Vite 从锁定的包中提供配套 JS 和 WASM，运行期间无需 CDN。
