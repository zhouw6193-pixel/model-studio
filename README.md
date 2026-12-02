# 模型工坊 Model Studio

浏览器和 Android 双端的 **3D（MMD/PMX）+ Live2D** 模型查看器与编辑器。

支持调姿、关键帧动画、光照、背景、截图导出。

![界面](docs/preview.png)

## 功能

| 功能 | 说明 |
|---|---|
| **3D 模型** | MMD/PMX 加载，322 根骨骼可调 |
| **Live2D** | Cubism 4 模型，眨眼、呼吸、跟随触摸、表情切换 |
| **调姿** | 选骨骼拖 X/Y/Z 旋转；Live2D 调参数滑块 |
| **姿势预设** | 存多套姿势，一键切换 |
| **关键帧动画** | 时间轴 + 缓入缓出插值，可预览任意时刻 |
| **VMD 动作** | 导入 `.vmd` 文件播放 |
| **光照** | 环境光/主光的强度、颜色、方位；背景渐变 |
| **背景** | 图片或视频，可模糊/变暗 |
| **截图** | 导出 PNG，支持透明背景 |
| **导入模型** | 三种方式：多选文件 / 选整个文件夹 / 直接选 `.zip` 自动解压 |
| **删除模型** | 顶栏 🗑 删当前选中的导入模型；面板「保存」页列出全部导入模型可逐个删（内置模型不可删） |

## 快速开始（浏览器）

```bash
cd web
python3 -m http.server 8080
```

打开 `http://127.0.0.1:8080/`，**用 Chrome**（vivo 等国产浏览器内核太老，WebGL2 支持不全）。

## Android

安装 `release/模型工坊-v1.3.8.apk`。

App 内置一个本地 HTTP 服务器（`127.0.0.1:8737`），把 assets 映射成网页给 WebView 加载，同时也能用浏览器直接访问调试。

### 调试

```bash
# WebView DevTools
adb forward tcp:9223 localabstract:webview_devtools_remote_<PID>
# 然后 chrome://inspect

# 或者直接用浏览器打开 App 内置服务
# http://127.0.0.1:8737/
```

## 自己编译 Android

需要 Android SDK + JDK 17。

```bash
cd android
gradle :app:assembleDebug
```

> 注意：`gradle.properties` 里的 `aapt2FromMavenOverride` 是给 arm64 proot 环境用的（aapt2 需要 QEMU 模拟），普通 x86 环境请删掉那两行。

## 导入模型

三种方式，顶栏三个按钮：

| 按钮 | 用法 |
|---|---|
| **＋** | 多选文件（PMX + 贴图，或 model3.json + moc3 + 贴图），也接受 `.zip` |
| **📁** | 选整个文件夹，递归读取（App 内走原生 SAF；浏览器用 File System Access API） |
| **🗑** | 删除当前选中的导入模型 |

zip 解压只保留模型需要的文件（`json / moc3 / pmx / png / jpg` 等），
会自动跳过皮肤包里常见的 `psd`、`txt`——有的包光 psd 就 125MB。

> 导入的模型只存在内存（blob URL / 临时缓存），刷新页面或重启 App 就没了，
> 这是有意的：模型体积大，不适合塞 localStorage。

## 模型文件

**仓库不含模型**——体积大，且模型有自己的版权（白洲梓模型是「灰色の猫」的二次创作，遵循蔚蓝档案同人指引）。

自己准备模型，按这个结构放：

```
web/models/
├── azusa/            ← 3D 模型
│   ├── Azusa.pmx
│   └── tex_*.png
└── atri/             ← Live2D 模型
    ├── atri_8.model3.json
    ├── atri_8.moc3
    └── atri_8.4096/texture_*.png
```

然后在 `web/js/main.js` 顶部的 `MODELS` 数组里加一条：

```js
const MODELS = [
  { id: 'azusa', name: '白洲梓 · MMD', type: '3d',     url: 'models/azusa/Azusa.pmx' },
  { id: 'atri',  name: 'Atri · Live2D', type: 'live2d', url: 'models/atri/atri_8.model3.json' },
];
```

或者直接用界面上的 **＋** 按钮导入（选 PMX + 所有贴图，一次多选）。

## 技术栈

```
three.js r130        3D 渲染
MMDLoader            PMX 解析
MMDToonShader        MMD 卡通着色
mmd-parser           PMX 二进制解析
pixi.js 6            Live2D 渲染
pixi-live2d-display  Live2D 封装
Cubism Core          Live2D 官方运行时
```

双 canvas 分层：`#gl`（three.js）+ `#l2d`（pixi），切换时隐藏而不是销毁。

## 踩过的坑

1. **`MMDLoader.js` 必须和 `MMDToonShader.js` 一起加载** —— 否则崩在 `Cannot read properties of undefined (reading 'vertexShader')`
2. **`mmd-parser` 所有 CDN 都 404** —— 只能用 `npm install mmd-parser` 拿
3. **blob URL 没有扩展名** —— `MMDLoader.load()` 的扩展名检查会拒绝，导入的模型要走 `loadPMX()` 直接解析
4. **Live2D 按宽度缩放偏小** —— 画布 2048×2048 但角色只占中间，要按高度铺满
5. **`animate()` 每帧覆盖 `rotation.y`** —— 用 DevTools 调角度会被立刻重置，得用变量控制
6. **重构 HTML 删了按钮但 JS 还在绑定** —— `bindUI` 抛错导致模型加载不出来，页面看着正常但什么都不显示
7. **Android 覆盖安装失败** —— `versionCode` 必须递增，否则需要 `-d` 参数
8. **WebView 里 `<input type="file">` 点了没反应** —— WebView 默认**不处理**文件选择，必须在 `WebChromeClient` 里覆写 `onShowFileChooser` 并自己 `startActivityForResult`，再在 `onActivityResult` 里把 `Uri[]` 回传。不写这段，页面上所有导入按钮全是死的（详见下面一节）
9. **WebView 的 `showDirectoryPicker` 是摆设** —— 因为 localhost 算安全上下文，`typeof window.showDirectoryPicker` 会返回 `"function"`，看着能用；实际调用后既不弹窗也不报错，直接挂住。选文件夹只能走 App 原生：`ACTION_OPEN_DOCUMENT_TREE` → 递归复制到 `cacheDir` → 本地 HTTP 服务暴露 `/__imported__/` → 网页 fetch
10. **cubism4 的 `url.resolve()` 会毁掉 blob URL** —— `blob:http://127.0.0.1:8737/xxx` 被它解析成 `blob:http//127.0.0.1:8737/xxx`（少一个冒号），贴图全部 404、模型白屏。解决：给 `Cubism4ModelSettings` 一个假的 http base，然后整个替换 `settings.resolveURL`
11. **Kotlin 的 `Regex.matches()` 是整串匹配** —— `"AnAn.moc3".matches(Regex("\\.(moc3)$"))` 返回 `false`，看着像"正则写错了"，其实要换成 `containsMatchIn()`
12. **国产 ROM 的 photopicker 会吞回调** —— `ACTION_GET_CONTENT` 如果带 `type="*/*"` + `EXTRA_MIME_TYPES` 多类型，vivo 的 `com.android.photopicker` 会接管 intent 但不把结果交回来，表现仍是"点了没反应"。改成单一类型塞 `type`、多类型一律放开不设 extras 才稳

## Android 文件选择（v1.3.1 修复）

WebView 里 `<input type="file">` 的点击**不会**自动弹选择器，这是 WebView 与浏览器的关键差异。完整链路：

```kotlin
// 1) 覆写 onShowFileChooser，把 callback 存起来
override fun onShowFileChooser(
    view: WebView,
    filePathCallback: ValueCallback<Array<Uri>>,
    fileChooserParams: FileChooserParams,
): Boolean {
    fileChooserCallback?.onReceiveValue(null)   // 补掉上一次没回传的
    fileChooserCallback = filePathCallback
    startActivityForResult(buildChooserIntent(fileChooserParams), REQ_FILE_CHOOSER)
    return true
}

// 2) 构造 intent —— 不要用 fileChooserParams.createIntent()，
//    它会把 accept=".pmx" 这种扩展名当 MIME 过滤，导致列表全空
private fun buildChooserIntent(params: FileChooserParams): Intent {
    val mimes = params.acceptTypes
        .map { it.substringBefore(';').trim().lowercase() }
        .filter { Regex("^[a-z]+/[a-z0-9+._*-]+$").matches(it) }
    return Intent(Intent.ACTION_GET_CONTENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        // 单类型直接给 type；多类型/纯扩展名一律放开
        type = if (mimes.size == 1) mimes[0] else "*/*"
    }
}

// 3) onActivityResult 自己解析 clipData（比 parseResult 抗 ROM 差异）
override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQ_FILE_CHOOSER) return super.onActivityResult(...)
    val cb = fileChooserCallback ?: return
    fileChooserCallback = null
    val clip = data?.clipData
    cb.onReceiveValue(
        when {
            resultCode != Activity.RESULT_OK || data == null -> null
            clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { clip.getItemAt(it).uri }
            else -> data.data?.let { arrayOf(it) }
        }
    )
}
```

验证方法：点按钮后 `adb shell dumpsys window | grep mCurrentFocus`，出现 `com.android.documentsui.picker.PickActivity` 才算真的通了。

## 许可

MIT。第三方库各自遵循自己的许可（three.js MIT、pixi.js MIT、Live2D Cubism 见官方条款）。
