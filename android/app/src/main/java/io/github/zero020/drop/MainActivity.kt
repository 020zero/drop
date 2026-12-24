package io.github.zero020.drop

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private lateinit var web: WebView
    private var chosen: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled") // only DROP's own pages are ever shown
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        WebView.setWebContentsDebuggingEnabled(applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0)
        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.night))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            webViewClient = Pages()
            webChromeClient = Chooser()
            setDownloadListener { url, _, disposition, kind, _ -> save(url, URLUtil.guessFileName(url, disposition, kind), disposition) }
        }
        val frame = FrameLayout(this).apply { addView(web) }
        frame.setOnApplyWindowInsetsListener { view, insets ->
            // The interface keeps clear of the status bar, the navigation bar and the keyboard.
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val room = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(room.left, room.top, room.right, room.bottom)
                WindowInsets.CONSUMED
            } else insets
        }
        setContentView(frame)
        CookieManager.getInstance().setCookie(Engine.address, "${Engine.cookie}; Path=/; HttpOnly; SameSite=Strict")
        Engine.start(this) { problem ->
            if (problem == null) web.loadUrl(Engine.address + handed(intent)) else Toast.makeText(this, problem, Toast.LENGTH_LONG).show()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val link = handed(intent)
        if (link.isNotEmpty()) web.loadUrl("about:blank").also { web.loadUrl(Engine.address + link) }
    }

    /** The link in a text that another app shared, in the form that DROP's page already understands. */
    private fun handed(intent: Intent?): String {
        if (intent?.action != Intent.ACTION_SEND) return ""
        val link = Regex("https?://\\S+").find(intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty())?.value ?: return ""
        return "/#link=" + Uri.encode(link)
    }

    private fun save(url: String, guess: String, disposition: String?) {
        val name = Regex("filename\\*=(?:UTF-8|utf-8)''([^;]+)").find(disposition.orEmpty())?.let { Uri.decode(it.groupValues[1]) } ?: guess
        thread {
            val said = runCatching { Downloads.save(this, url, name) }.fold({ Log.i("drop", "saved $name to $it"); "Saved to Downloads" }, { Log.e("drop", "save", it); it.message ?: "Could not save the file" })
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
}
