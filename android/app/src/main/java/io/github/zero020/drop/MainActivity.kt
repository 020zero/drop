package io.github.zero020.drop

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import kotlin.concurrent.thread

/** One window with DROP's own interface, served by the engine on this phone. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var chosen: ValueCallback<Array<Uri>>? = null
    @Volatile private var shared = ""
    private lateinit var cover: View
    private var engineVersion = 0

    @SuppressLint("SetJavaScriptEnabled") // only DROP's own pages are ever shown
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        WebView.setWebContentsDebuggingEnabled(applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0)
        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.night))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            webViewClient = Pages()
            webChromeClient = Chooser()
            addJavascriptInterface(Bridge(), "dropApp")
            setDownloadListener { url, _, disposition, kind, _ -> save(url, URLUtil.guessFileName(url, disposition, kind), disposition) }
        }
        val frame = FrameLayout(this).apply { addView(web) }
        frame.setOnApplyWindowInsetsListener { view, insets ->
            // The interface keeps clear of the status bar, the navigation bar and the keyboard.
            if (Build.VERSION.SDK_INT >= 30) {
                val room = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(room.left, room.top, room.right, room.bottom)
                WindowInsets.CONSUMED
            } else insets
        }
        cover = layoutInflater.inflate(R.layout.cover, frame, false).also { frame.addView(it) }
        setContentView(frame)
        shared = linkIn(intent)
        // Phones get a new web engine several times a year. One without updates could not show the interface.
        val version = WebView.getCurrentWebViewPackage()
        engineVersion = version?.versionName?.substringBefore('.')?.toIntOrNull() ?: 0
        val old = engineVersion < 111
        Engine.start(this) { problem ->
            if (problem != null) { say("$problem\n\n${getString(R.string.again)}"); cover.setOnClickListener { recreate() } }
            else if (!old) CookieManager.getInstance().setCookie(Engine.address, "${Engine.cookie}; Path=/; HttpOnly; SameSite=Strict") { web.loadUrl(Engine.address + "/") }
        }
        if (old) {
            say(getString(R.string.old_web))
            cover.setOnClickListener { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=${version?.packageName ?: "com.google.android.webview"}"))) } }
        } else cover.postDelayed({ if (Engine.unpacking) say(getString(R.string.first_start)) }, 1200)
    }

    private fun say(what: String) { cover.findViewById<TextView>(R.id.about).text = what }

    override fun onStart() {
        super.onStart()
        visible = true
        Engine.ended = { recreate() } // that starts it again
        if (web.url != null && !Engine.alive) recreate() // it ended while nobody was looking
    }

    override fun onStop() { visible = false; Engine.ended = null; super.onStop(); letGo() }

    /**
     * Every web engine borrows fonts from Google's services when it starts. Those before version 116 only give them back when memory
     * is cleaned up, and until then Android would end DROP, with its downloads, whenever Google's services are updated.
     */
    private fun letGo() { if (engineVersion < 116) Runtime.getRuntime().gc() }

    override fun onDestroy() {
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        shared = linkIn(intent).ifEmpty { return }
        web.evaluateJavascript("dispatchEvent(new Event('drop-shared'))", null)
    }

    /** Apps share a link together with a sentence or a title. */
    private fun linkIn(intent: Intent?) =
        if (intent?.action != Intent.ACTION_SEND) "" else Regex("https?://\\S+").findAll(intent.getCharSequenceExtra(Intent.EXTRA_TEXT).toString()).joinToString("\n") { it.value }

    /** What the page may ask of the app. See web/lib/app.ts. */
    private inner class Bridge {
        @JavascriptInterface fun paste(): String = getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this@MainActivity)?.toString().orEmpty()

        @JavascriptInterface fun shared(): String = shared.also { shared = "" }

        @JavascriptInterface fun started(ids: String, save: Boolean) = runOnUiThread {
            DownloadService.follow(this@MainActivity, ids.split(","), save)
            // Only now is it clear what a notification would be for. Everything works without them too.
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 2)
        }
    }

    private fun save(url: String, guess: String, disposition: String?) {
        val name = Regex("filename\\*=(?:UTF-8|utf-8)''([^;]+)").find(disposition.orEmpty())?.let { Uri.decode(it.groupValues[1]) } ?: guess
        thread {
            val said = runCatching { Downloads.save(this, url.removePrefix(Engine.address), name) }.fold({ Log.i("drop", "saved $name to $it"); "Saved to Downloads" }, { Log.e("drop", "save", it); it.message ?: "Could not save the file" })
            runOnUiThread { Toast.makeText(this, said, Toast.LENGTH_SHORT).show() }
        }
    }

    @Deprecated("The replacement is part of a library that DROP does not need otherwise")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    @Deprecated("The replacement is part of a library that DROP does not need otherwise")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        val clip = data?.clipData
        val files = if (result != RESULT_OK || data == null) null else if (clip != null) Array(clip.itemCount) { clip.getItemAt(it).uri } else data.data?.let { arrayOf(it) }
        chosen?.onReceiveValue(files)
        chosen = null
    }

    private inner class Pages : WebViewClient() {
        override fun onPageCommitVisible(view: WebView, url: String) {
            cover.visibility = View.GONE
            for (after in longArrayOf(2000, 5000, 10_000)) view.postDelayed({ letGo() }, after)
        }

        /** Android may end the web engine to get memory back. Downloads go on without it; the window opens anew. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w("drop", "the web engine ended")
            recreate()
            return true
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.toString().startsWith(Engine.address + "/")) return false
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
            return true
        }
    }

    private inner class Chooser : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, answer: ValueCallback<Array<Uri>>, wanted: FileChooserParams): Boolean {
            chosen?.onReceiveValue(null)
            chosen = answer
            val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("video/*", "audio/*", "image/*")).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            @Suppress("DEPRECATION")
            return runCatching { startActivityForResult(pick, 1) }.onFailure { chosen = null }.isSuccess
        }
    }

    companion object { @Volatile var visible = false }
}
