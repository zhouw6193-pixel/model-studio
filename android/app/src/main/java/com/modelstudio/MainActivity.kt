package com.modelstudio

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var server: AssetServer

    /** WebView 的 <input type=file> 回调，同一时刻只允许一个 */
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    /** 原生「导入文件夹」把文件复制到这里，再通过 /__imported__/ 暴露给网页 */
    private lateinit var importedRoot: File

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 0) 导入目录（每次启动清空，避免缓存无限涨）
        importedRoot = File(cacheDir, "imported")
        runCatching { importedRoot.deleteRecursively() }
        importedRoot.mkdirs()

        // 1) 先起本地服务（调试端口 8737）
        server = AssetServer(assets, 8737, importedRoot)
        if (!server.start()) {
            Log.e(TAG, "本地服务启动失败，退回 file:// 模式")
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
            @Suppress("DEPRECATION")
            setSupportZoom(false)
        }

        WebView.setWebContentsDebuggingEnabled(true)   // 允许 chrome://inspect 调试

        // 3) 给网页一个原生目录选择入口
        //    （WebView 里的 showDirectoryPicker 是坏的：调用后既不弹窗也不报错）
        webView.addJavascriptInterface(HostBridge(), "AndroidHost")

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
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback

                val intent = buildChooserIntent(fileChooserParams)
                return try {
                    startActivityForResult(intent, REQ_FILE_CHOOSER)
                    true
                } catch (e: ActivityNotFoundException) {
                    Log.e(TAG, "没有可用的文件选择器", e)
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
                val host = request.url.host ?: return true
                return host != "127.0.0.1" && host != "localhost"
            }
        }

        val target = if (server.running) server.url else "file:///android_asset/index.html"
        Log.i(TAG, "loading $target")
        webView.loadUrl(target)

        // 4) 返回键：优先网页后退
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    /** 暴露给网页的原生能力 */
    inner class HostBridge {
        @JavascriptInterface
        fun pickDirectory() {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    )
                }
                try {
                    startActivityForResult(intent, REQ_DIR_TREE)
                } catch (e: Exception) {
                    Log.e(TAG, "打不开目录选择器", e)
                    evalJs("window.__onDirError && window.__onDirError('系统没有目录选择器')")
                }
            }
        }

        @JavascriptInterface
        fun available(): Boolean = true
    }

    /**
     * 手动构造选择器 Intent。
     * 不用 FileChooserParams.createIntent()，因为部分国产 ROM 会把
     * accept=".vmd" 这种扩展名当 MIME 过滤，导致文件列表全空。
     */
    private fun buildChooserIntent(params: WebChromeClient.FileChooserParams): Intent {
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

        if (requestCode == REQ_DIR_TREE) {
            val tree = data?.data
            if (resultCode != Activity.RESULT_OK || tree == null) {
                evalJs("window.__onDirCancel && window.__onDirCancel()")
                return
            }
            Thread { importTree(tree) }.start()
            return
        }

        super.onActivityResult(requestCode, resultCode, data)
    }

    /** 递归把选中的目录复制进 cacheDir/imported/<id>/，再把相对路径清单回传网页 */
    private fun importTree(treeUri: Uri) {
        try {
            val id = "d" + System.currentTimeMillis().toString(36)
            val dest = File(importedRoot, id)
            dest.mkdirs()

            val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
            val stack = ArrayDeque<Pair<String, File>>()
            stack.addLast(rootDocId to dest)
            var count = 0
            val errors = mutableListOf<String>()

            while (stack.isNotEmpty()) {
                val (docId, dir) = stack.removeLast()
                dir.mkdirs()
                val children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
                contentResolver.query(
                    children,
                    arrayOf(
                        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_MIME_TYPE,
                    ),
                    null, null, null,
                )?.use { c ->
                    while (c.moveToNext()) {
                        val childId = c.getString(0)
                        val name = c.getString(1) ?: continue
                        val mime = c.getString(2)
                        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                            stack.addLast(childId to File(dir, name))
                            continue
                        }
                        // 跳过 psd / 说明文档之类，省内存也省时间
                        if (!KEEP_EXT.containsMatchIn(name)) continue
                        val uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
                        val target = File(dir, name)
                        runCatching {
                            val ins = contentResolver.openInputStream(uri)
                                ?: throw IllegalStateException("openInputStream 返回 null")
                            ins.use { input ->
                                target.outputStream().use { out -> input.copyTo(out) }
                            }
                            count++
                        }.onFailure {
                            Log.w(TAG, "复制失败 $name", it)
                            if (errors.size < 3) errors.add("$name: ${it.message ?: it.javaClass.simpleName}")
                        }
                    }
                }
            }

            val rels = mutableListOf<String>()
            dest.walkTopDown().forEach { f ->
                if (f.isFile) rels.add(f.relativeTo(dest).invariantSeparatorsPath)
            }
            Log.i(TAG, "目录导入完成：$count 个文件，回传 ${rels.size} 条")

            if (rels.isEmpty()) {
                val detail = if (errors.isEmpty()) "（没读到任何文件）" else errors.joinToString(" / ")
                evalJs("window.__onDirError && window.__onDirError('文件夹里没有模型文件 ${detail.replace("'", " ").replace("\n", " ")}')")
            } else {
                evalJs("window.__onDirImported && window.__onDirImported(${JSONObject.quote(id)}, ${JSONArray(rels)})")
            }
        } catch (e: Exception) {
            Log.e(TAG, "目录导入失败", e)
            val msg = (e.message ?: "未知错误").replace("'", " ")
            evalJs("window.__onDirError && window.__onDirError('$msg')")
        }
    }

    private fun evalJs(js: String) {
        runOnUiThread { runCatching { webView.evaluateJavascript(js, null) } }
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
        private const val REQ_DIR_TREE = 0x5A12
        private const val TAG = "MainActivity"

        private val KEEP_EXT =
            Regex("\\.(json|moc3|pmx|pmd|png|jpe?g|webp|bmp|tga|vmd)$", RegexOption.IGNORE_CASE)
    }
}
