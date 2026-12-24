package io.github.zero020.drop

import android.annotation.SuppressLint
import android.content.Context
import android.net.LocalServerSocket
import android.net.LocalSocket
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.DataInputStream
import java.io.DataOutputStream
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * YouTube hands out its addresses in a form that only its own script can read. This runs that script in the phone's web
 * engine, which is many times faster than QuickJS. The page around it has no network and can reach nothing but this object.
 * The downloader asks through a socket that only this app may use. See backend/app/scripts.py.
 */
object Scripts {
    private const val LARGEST = 32 * 1024 * 1024
    val address = "drop-${UUID.randomUUID()}"

    private class Task(val code: String) { val answer = CompletableFuture<String>() }
    private val tasks = ConcurrentHashMap<String, Task>()
    private var page: WebView? = null
    private var ready = false
    private var serving = false

    @Synchronized fun serve(app: Context) {
        if (serving) return
        serving = true
        val socket = LocalServerSocket(address)
        thread(name = "scripts", isDaemon = true) { while (true) { val caller = socket.accept(); thread(isDaemon = true) { runCatching { answer(app, caller) }.onFailure { Log.e("drop", "script", it) } } } }
    }

    private fun answer(app: Context, caller: LocalSocket) = caller.use {
        if (it.peerCredentials.uid != Process.myUid()) return
        val source = DataInputStream(it.inputStream)
        val size = source.readInt()
        require(size in 1..LARGEST)
        val code = String(ByteArray(size).also(source::readFully))
        val start = SystemClock.elapsedRealtime()
        val said = run(app, code).toByteArray()
        Log.i("drop", "script of ${size / 1000} kB took ${SystemClock.elapsedRealtime() - start} ms")
        DataOutputStream(it.outputStream).run { writeInt(said.size); write(said); flush() }
    }

    private fun run(app: Context, code: String): String {
        val id = UUID.randomUUID().toString()
        val task = Task(code)
        tasks[id] = task
        Handler(Looper.getMainLooper()).post { if (ready) go(id) else open(app) }
        try { return task.answer.get(60, TimeUnit.SECONDS) } finally { tasks.remove(id) }
    }

    private fun go(id: String) = page!!.evaluateJavascript("go('$id')", null)

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun open(app: Context) {
        if (page != null) return
        page = WebView(app).apply {
            settings.javaScriptEnabled = true
            settings.blockNetworkLoads = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            addJavascriptInterface(Host(), "host")
            webViewClient = Watch()
            loadDataWithBaseURL("https://scripts.invalid/", PAGE, "text/html", "utf-8", null)
        }
    }

    /** Android may end the web engine to get memory back. The next script then starts a new one. */
    private class Watch : WebViewClient() {
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            view.destroy()
            page = null
            ready = false
            tasks.values.forEach { it.answer.completeExceptionally(IllegalStateException("The web engine was closed")) }
            return true
        }
    }

    private class Host {
        @JavascriptInterface fun ready() { Handler(Looper.getMainLooper()).post { ready = true; tasks.keys.forEach(::go) } }
        @JavascriptInterface fun code(id: String) = tasks[id]?.code.orEmpty()
        @JavascriptInterface fun done(id: String, said: String) { tasks[id]?.answer?.complete(said) }
        @JavascriptInterface fun failed(id: String, why: String) { tasks[id]?.answer?.completeExceptionally(IllegalStateException(why)) }
    }

    /** Beside the page, in a worker, so DROP's own interface keeps moving meanwhile. */
    private const val PAGE = """<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"><script>
function go(id) {
  const address = URL.createObjectURL(new Blob(["const said = []; globalThis.console = { log: (text) => said.push(text), warn() {}, error() {} };\n", host.code(id), "\n;postMessage(said.join('\\n'));"]));
  const worker = new Worker(address);
  const end = () => { worker.terminate(); URL.revokeObjectURL(address); };
  worker.onmessage = (event) => { host.done(id, String(event.data)); end(); };
  worker.onerror = (event) => { host.failed(id, String(event.message)); end(); };
}
host.ready();
</script>"""
}
