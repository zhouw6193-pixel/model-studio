package com.modelstudio

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var server: AssetServer

    /** WebView 的 <input type=file> 回调，同一时刻只允许一个 */
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 1) 先起本地服务（调试端口 8737）
        server = AssetServer(assets, 8737)
        if (!server.start()) {
            Log.e("MainActivity", "本地服务启动失败，退回 file:// 模式")
        }

        // 2) WebView
        webView = WebView(this)
        setContentView(webView)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true          // localStorage（配置保存要用）
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true         // 允许读 content:// 选中的文件
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            // WebGL 相关
            @Suppress("DEPRECATION")
            setSupportZoom(false)
        }

        WebView.setWebContentsDebuggingEnabled(true)   // 允许 chrome://inspect 调试

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(msg: ConsoleMessage): Boolean {
                Log.d("WebView", "${msg.message()} @${msg.lineNumber()}")
                return true
            }

            /**
             * 关键：没有这个，页面里的 <input type="file"> 点了不会有任何反应。
             * 导入模型 / 导入 VMD / 添加背景 / 导入姿势 四个入口全靠它。
             */
            override fun onShowFileChooser(
                view: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                // 上一次的没回传就补一个 null，避免 WebView 卡住
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback

                val intent = buildChooserIntent(fileChooserParams)
                return try {
                    startActivityForResult(intent, REQ_FILE_CHOOSER)
                    true
                } catch (e: ActivityNotFoundException) {
                    Log.e("MainActivity", "没有可用的文件选择器", e)
                    fileChooserCallback = null
                    filePathCallback.onReceiveValue(null)
                    false
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                // 只允许本地服务内的导航
                val host = request.url.host ?: return true
                return host != "127.0.0.1" && host != "localhost"
            }
        }

        val target = if (server.running) server.url else "file:///android_asset/index.html"
        Log.i("MainActivity", "loading $target")
        webView.loadUrl(target)

        // 3) 返回键：优先网页后退
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    /**
     * 手动构造选择器 Intent。
     * 不用 FileChooserParams.createIntent()，因为部分国产 ROM 会把
     * accept=".vmd" 这种扩展名当 MIME 过滤，导致文件列表全空。
     */
    private fun buildChooserIntent(params: WebChromeClient.FileChooserParams): Intent {
        // 只保留合法 MIME（image/*、model/gltf-binary 这类），
        // accept=".vmd" 这种扩展名会被丢弃，让用户能自由挑文件
        val mimePattern = Regex("^[a-z]+/[a-z0-9+._*-]+$")
        val mimes = params.acceptTypes
            .map { it.substringBefore(';').trim().lowercase() }
            .filter { mimePattern.matches(it) }
            .distinct()

        val multiple = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        Log.d(TAG, "onShowFileChooser accept=${params.acceptTypes.toList()} mimes=$mimes multiple=$multiple")

        return Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            if (multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)

            when {
                // 单一类型（如 accept="image/*"）直接交给 type 过滤，最可靠
                mimes.size == 1 -> type = mimes[0]
                // 多类型或纯扩展名：一律放开。
                // 国产 ROM 的 photopicker 对 EXTRA_MIME_TYPES + type="*/*" 组合会吞掉回调，
                // 所以这里不设 extras，宁可让用户多翻两下。
                else -> type = "*/*"
            }
        }
    }

    @Deprecated("WebView 文件选择回调需要同步拿结果，走旧的 startActivityForResult 最稳")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == REQ_FILE_CHOOSER) {
            val cb = fileChooserCallback
            fileChooserCallback = null
            if (cb == null) {
                super.onActivityResult(requestCode, resultCode, data)
                return
            }
            cb.onReceiveValue(parseChooserResult(resultCode, data))
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    /** 自己解析，比 FileChooserParams.parseResult 更抗 ROM 差异（多选可能只给 clipData） */
    private fun parseChooserResult(resultCode: Int, data: Intent?): Array<Uri>? {
        if (resultCode != Activity.RESULT_OK || data == null) return null
        val clip = data.clipData
        if (clip != null && clip.itemCount > 0) {
            return Array(clip.itemCount) { clip.getItemAt(it).uri }
        }
        val single = data.data
        return if (single != null) arrayOf(single) else null
    }

    override fun onDestroy() {
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        runCatching { webView.destroy() }
        server.stop()
        super.onDestroy()
    }

    companion object {
        private const val REQ_FILE_CHOOSER = 0x5A11
        private const val TAG = "MainActivity"
    }
}
