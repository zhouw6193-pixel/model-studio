# 模型工坊 Model Studio

一个在浏览器里同时加载 **3D（MMD/PMX）** 和 **Live2D** 模型的查看器，带光照、动作、相机调节，配置可保存。

## 打开

```bash
cd model-studio
python3 -m http.server 8737 --bind 0.0.0.0
```

手机 Chrome 打开 `http://127.0.0.1:8737/`

> 用 Chrome，别用 vivo 自带浏览器（内核太老，WebGL2 支持不全）。

## 功能

| 面板 | 能调什么 |
|---|---|
| **光照** | 环境光强度/颜色、主光强度/颜色/方位角仰角、背景渐变上下色 |
| **动作** | 动作列表、播放/停止、速度、自动旋转 |
| **视角** | 相机距离、高度、FOV、一键重置 |
| **保存** | 存到浏览器 / 读取 / 恢复默认 / 导出 JSON |

配置自动存在 `localStorage['model-studio.config.v1']`，下次打开自动恢复。

## 加新模型

改 `js/main.js` 顶部的 `MODELS` 数组：

```js
const MODELS = [
  { id: 'azusa', name: '白洲梓 · MMD (PMX)', type: '3d',     url: 'models/azusa/Azusa.pmx' },
  { id: 'atri',  name: 'Atri · Live2D',      type: 'live2d', url: 'models/atri/atri_8.model3.json' },
  // 加一条就行：
  // { id: 'xxx', name: 'xxx', type: 'live2d', url: 'models/xxx/xxx.model3.json' },
];
```

把模型文件夹放进 `models/` 即可。

## 目录

```
model-studio/
├── index.html          界面
├── css/style.css       样式
├── js/main.js          全部逻辑（约 600 行）
├── lib/                第三方库（已本地化，不依赖 CDN）
│   ├── three.min.js            three.js r130
│   ├── mmdparser.min.js        PMX 二进制解析
│   ├── MMDToonShader.js        MMD 卡通着色器
│   ├── MMDLoader.js            PMX 加载器
│   ├── pixi.min.js             pixi.js 6
│   ├── live2dcubismcore.min.js Live2D 官方运行时
│   └── cubism4.min.js          pixi-live2d-display
└── models/
    ├── azusa/         白洲梓 PMX + 8 张贴图
    └── atri/          Atri Live2D
```

## 双引擎怎么共存的

两个 `<canvas>` 叠在一起：

```
#stage
 ├── #gl    three.js  → 3D 模型（z-index 1）
 └── #l2d   pixi.js   → Live2D 模型（z-index 2）
```

切换模型时，把不用的那层加 `.hide`（`opacity:0` + `pointer-events:none`），而不是销毁——这样切回来不用重新加载。

## 已知限制

- **MMD 动作**：PMX 本身不带动作，需要 `.vmd` 文件（目前没做加载器）
- **Live2D 光照**：Live2D 没有真实光照系统，用 CSS `filter: brightness()` 模拟，效果不如 3D 真实
- **VRM 没支持**：要加需要 `three-vrm` 库 + `GLTFLoader`

## 踩过的坑

1. `MMDLoader.js` 单独加载会崩，报 `Cannot read properties of undefined (reading 'vertexShader')`——它依赖 `MMDToonShader.js`，四个文件必须一起上
2. `mmd-parser` 所有 CDN 都 404，最后用 `npm install mmd-parser` 拿的
3. Live2D 按宽度缩放会偏小（画布 2048×2048 但角色只占中间），改成按高度铺满才对
4. `animate()` 每帧覆盖 `rotation.y`，用 DevTools 调角度会被立刻重置，得用变量控制
