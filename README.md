# EyeCatch

## 运行

**Windows 10 / 11 x64** · 需要 .NET Framework 4.8 和 Microsoft Edge WebView2 运行时。

1. [下载 Windows x64 免安装版 1.0.0](https://github.com/Beater-221E/eyecatch/releases/download/v1.0.0/EyeCatch-1.0.0-Windows-x64.zip)，将 ZIP 完整解压到可写目录。
2. 双击 `EyeCatch.exe`，选择场景后点击「应用为壁纸」。点击「恢复桌面」可返回工作台。

**从源码运行** · 需要 Node.js 22.18+ 和 pnpm。在项目根目录执行 `pnpm install --frozen-lockfile`，然后选择一条命令。

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动[网页模拟器](http://127.0.0.1:5173/)或[双屏预览](http://127.0.0.1:5173/desktop.html?preview=dual) |
| `pnpm run studio` | 构建 Windows 工作台，双击 `release/EyeCatch/EyeCatch.exe` 运行 |
| `pnpm run desktop` | 构建工作台并在 `release/` 生成免安装 ZIP |

## 添加素材

以下目录都在 `EyeCatch.exe` 旁。每项素材单独建一个子文件夹。ZIP 先解压，保留贴图和配套文件的相对路径。

| 素材 | 放置目录 | 支持的内容 |
| --- | --- | --- |
| 角色模型 | `Assets/Models/` | PMX、PMD、VRM、GLB、glTF |
| 动作与表情 | `Assets/Motions/` | VMD、VRMA、BVH，配套表情、口型和眼神放在同一文件夹 |
| 场景与背景 | `Assets/Scenes/` | 图片、HDR、EXR、3D 舞台或 `scene.json` |
| 渲染方案 | `Assets/Presets/` | `preset.json` |

## 项目组成

| 路径 | 功能 |
| --- | --- |
| `desktop/` | Windows 宿主、桌面壁纸、托盘、显示器和素材管理 |
| `desktop.html`、`wallpaper.html`、`src/desktop/` | 工作台、壁纸渲染、播放控制和三视图校准 |
| `index.html`、`src/ui/` | 网页模拟器与交互界面 |
| `src/core/`、`src/adapters/`、`src/session/` | 多屏投影、设备适配和窗口同步 |
| `src/eye/`、`src/scene/` | 头部跟踪、角色、动作、物理和光照 |
| `public/` | 运行时资源、图标和内置示例动作 |
| `scripts/`、`tests/`、`docs/` | 构建与转换脚本、测试、[使用说明](docs/wallpaper.md) |
