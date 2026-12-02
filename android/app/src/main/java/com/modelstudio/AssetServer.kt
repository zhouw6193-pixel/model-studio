package com.modelstudio

import android.content.res.AssetManager
import android.util.Log
import java.io.BufferedInputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors

/**
 * 极简静态文件服务器：把 assets 目录映射到 http://127.0.0.1:PORT
 *
 * 为什么不用 WebViewAssetLoader：
 *  - 自己的服务器能同时给 WebView 和外部浏览器用（调试方便）
 *  - 能控制 MIME（.pmx / .moc3 这些冷门扩展名 WebViewAssetLoader 会当二进制）
 */
class AssetServer(
    private val assets: AssetManager,
    private val port: Int = 8737,
    /** 原生「导入文件夹」复制过来的文件，通过 /__imported__/ 暴露给网页 */
    private val importedRoot: File? = null,
) {
    companion object {
        private const val TAG = "AssetServer"
        const val IMPORTED_PREFIX = "__imported__/"
    }

    private var server: ServerSocket? = null
    private val pool = Executors.newFixedThreadPool(4)

    @Volatile
    var running = false
        private set

    val url: String get() = "http://127.0.0.1:$port/"

    fun start(): Boolean {
        if (running) return true
        return try {
            server = ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"))
            running = true
            Thread({
                while (running) {
                    try {
                        val s = server?.accept() ?: break
                        pool.execute { handle(s) }
                    } catch (e: IOException) {
                        if (running) Log.w(TAG, "accept failed", e)
                    }
                }
            }, "asset-server").start()
            Log.i(TAG, "started on $url")
            true
        } catch (e: Exception) {
            Log.e(TAG, "start failed", e)
            running = false
            false
        }
    }

    fun stop() {
        running = false
        runCatching { server?.close() }
        server = null
        pool.shutdownNow()
    }

    private fun handle(socket: Socket) {
        try {
            socket.use { s ->
                val input = BufferedInputStream(s.getInputStream())
                val requestLine = readLine(input) ?: return
                // 吃掉剩余 header
                while (true) {
                    val line = readLine(input) ?: break
                    if (line.isEmpty()) break
                }

                val parts = requestLine.split(' ')
                if (parts.size < 2) return
                val rawPath = parts[1]
                val path = rawPath.substringBefore('?').trimStart('/').ifEmpty { "index.html" }

                val bytes = if (path.startsWith(IMPORTED_PREFIX)) {
                    readImported(path.removePrefix(IMPORTED_PREFIX))
                } else {
                    readAsset(path)
                }
                val out = s.getOutputStream()
                if (bytes == null) {
                    writeResponse(out, 404, "text/plain", "404 Not Found".toByteArray())
                } else {
                    writeResponse(out, 200, mimeOf(path), bytes)
                }
                out.flush()
            }
        } catch (e: Exception) {
            Log.w(TAG, "handle failed", e)
        }
    }

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val b = input.read()
            if (b == -1) return if (sb.isEmpty()) null else sb.toString()
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(b.toChar())
        }
        return sb.toString()
    }

    private fun readAsset(path: String): ByteArray? = try {
        assets.open(path).use { it.readBytes() }
    } catch (e: FileNotFoundException) {
        // 目录请求 → 回退 index.html（单页应用）
        if (!path.contains('.')) {
            runCatching { assets.open("index.html").use { it.readBytes() } }.getOrNull()
        } else null
    } catch (e: IOException) {
        null
    }

    /** 读 /__imported__/ 下的文件，带 URL 解码与目录穿越防护 */
    private fun readImported(rel: String): ByteArray? {
        val root = importedRoot ?: return null
        return try {
            // 文件名里可能有空格 / 中文，网页那边是 encodeURI 过的
            val decoded = java.net.URLDecoder.decode(rel.replace("+", "%2B"), "UTF-8")
            val f = File(root, decoded)
            val rootPath = root.canonicalPath
            if (!f.canonicalPath.startsWith(rootPath)) return null
            if (!f.isFile) null else f.readBytes()
        } catch (e: Exception) {
            Log.w(TAG, "readImported failed: $rel", e)
            null
        }
    }

    private fun writeResponse(out: OutputStream, code: Int, mime: String, body: ByteArray) {
        val head = buildString {
            append("HTTP/1.1 $code ${if (code == 200) "OK" else "Not Found"}\r\n")
            append("Content-Type: $mime\r\n")
            append("Content-Length: ${body.size}\r\n")
            append("Cache-Control: no-cache\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Connection: close\r\n\r\n")
        }
        out.write(head.toByteArray())
        out.write(body)
    }

    private fun mimeOf(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
        "html", "htm" -> "text/html; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "js", "mjs" -> "application/javascript; charset=utf-8"
        "json" -> "application/json; charset=utf-8"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "wasm" -> "application/wasm"
        "pmx", "pmd", "moc3", "vmd" -> "application/octet-stream"
        "svg" -> "image/svg+xml"
        else -> "application/octet-stream"
    }
}
