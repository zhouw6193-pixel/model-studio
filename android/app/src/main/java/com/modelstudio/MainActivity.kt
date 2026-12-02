package com.modelstudio

import android.annotation.SuppressLint
import android.os.Bundle
import android.util.Log
import android.webkit.ConsoleMessage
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
            allowContentAccess = true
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

    override fun onDestroy() {
        runCatching { webView.destroy() }
        server.stop()
        super.onDestroy()
    }
}
