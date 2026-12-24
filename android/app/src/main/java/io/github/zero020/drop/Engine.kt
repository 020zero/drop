package io.github.zero020.drop

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/** DROP's own server, running on this phone and for this app only. */
object Engine {
    private const val TAG = "drop"
    private const val COOKIE = "drop_key"

    /** Any app on the phone can reach the port, so every request has to carry this. It is new at every start and never leaves the app. */
    private val key = ByteArray(32).also { SecureRandom().nextBytes(it) }.let { Base64.encodeToString(it, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP) }
    @Volatile private var port = 0
    val address get() = "http://127.0.0.1:$port"
    val cookie get() = "$COOKIE=$key"

    /** True during the first start of every installed version. */
    @Volatile var unpacking = false; private set
    @Volatile private var process: Process? = null
    val alive get() = process?.isAlive == true
    /** Told on the main thread when an engine that worked ends by itself, for example because Android wanted its memory back. */
    @Volatile var ended: (() -> Unit)? = null
    private val ends = ArrayDeque<Long>()
    private var starting = false
    private val waiting = mutableListOf<(String?) -> Unit>()
    private val main = Handler(Looper.getMainLooper())

    /** Calls back on the main thread: with null when the engine answers, or with what went wrong. */
    @Synchronized
    fun start(context: Context, then: (String?) -> Unit) {
        if (alive && !starting) return then(null)
        waiting += then
        if (starting) return
        starting = true
        val app = context.applicationContext
        thread(name = "engine") {
            val problem = runCatching { launch(app) }.fold({ null }, { Log.e(TAG, "engine", it); it.message ?: it.toString() })
            synchronized(this) {
                starting = false
                waiting.toList().also { waiting.clear() }
            }.forEach { main.post { it(problem) } }
        }
    }

    private fun launch(app: Context) {
        val begin = SystemClock.elapsedRealtime()
        val home = unpack(app)
        val unpacked = SystemClock.elapsedRealtime()
        val programs = app.applicationInfo.nativeLibraryDir
        Scripts.serve(app)
        val built = ProcessBuilder("$programs/libdrop_python.so", "-I", "-X", "utf8", "$home/drop/backend/run.py").directory(app.filesDir).redirectErrorStream(true)
        built.environment().putAll(mapOf(
            "DROP_PYTHON_HOME" to home.path, "LD_LIBRARY_PATH" to programs, "HOME" to app.filesDir.path, "TMPDIR" to app.cacheDir.path,
            "DROP_BIND" to "127.0.0.1", "DROP_PORT" to "0", "DROP_ACCESS_KEY" to key,
            "DROP_DATA_DIR" to File(app.noBackupFilesDir, "data").path, "DROP_WEB_DIR" to "$home/drop/web", "DROP_UPDATES" to File(app.noBackupFilesDir, "updates").path,
            "DROP_RETENTION_HOURS" to "1", "DROP_UPLOAD_RETENTION_HOURS" to "1", // what is in Downloads already does not need a second place for long
            "DROP_FFMPEG" to "$programs/libdrop_ffmpeg.so", "DROP_FFPROBE" to "$programs/libdrop_ffprobe.so", "DROP_QUICKJS" to "$programs/libdrop_qjs.so", "DROP_SCRIPTS" to Scripts.address,
        ))
        port = 0
        val started = built.start()
        process = started
        val told = Regex("port (\\d+)")
        thread(name = "engine-log", isDaemon = true) { started.inputStream.bufferedReader().forEachLine { line -> told.matchEntire(line)?.let { port = it.groupValues[1].toInt() } ?: Log.i(TAG, line) } }
        while (port == 0 || !answers()) {
            if (!started.isAlive) error("The engine stopped with code ${started.exitValue()}")
            if (SystemClock.elapsedRealtime() - unpacked > 60_000) { started.destroyForcibly(); error("The engine did not answer") }
            SystemClock.sleep(40)
        }
        Log.i(TAG, "engine ready: unpacked in ${unpacked - begin} ms, started in ${SystemClock.elapsedRealtime() - unpacked} ms")
        thread(name = "engine-end", isDaemon = true) {
            started.waitFor()
            Log.w(TAG, "the engine ended")
            main.post {
                val now = SystemClock.elapsedRealtime()
                ends.addLast(now)
                while (now - ends.first() > 60_000) ends.removeFirst()
                if (process === started && ends.size <= 3) ended?.invoke() // one that ends again and again is left alone
            }
        }
    }

    private fun answers() = runCatching { request("/api/health").run { (responseCode == 200).also { disconnect() } } }.getOrDefault(false)

    /** Only to DROP's own server, because the key goes along. */
    fun request(path: String): HttpURLConnection {
        require(path.startsWith("/")) { "Not an address of DROP" }
        return (URL(address + path).openConnection() as HttpURLConnection).apply {
            setRequestProperty("Cookie", cookie)
            connectTimeout = 3000
        }
    }

    fun json(path: String, method: String = "GET"): JSONObject = request(path).run {
        requestMethod = method
        try { JSONObject(inputStream.bufferedReader().readText()) } finally { disconnect() }
    }

    /** Python and DROP's files, once for every installed version. A half-finished folder never gets the final name. */
    private fun unpack(app: Context): File {
        val stamp = app.packageManager.getPackageInfo(app.packageName, 0).lastUpdateTime
        val root = File(app.noBackupFilesDir, "engine")
        val home = File(root, "$stamp")
        if (home.isDirectory) return home
        unpacking = true
        root.deleteRecursively()
        val half = File(root, "half").apply { mkdirs() }
        app.assets.open("engine.zip").use { extract(it, half) }
        check(half.renameTo(home)) { "The engine could not be unpacked" }
        unpacking = false
        return home
    }

    private fun extract(source: InputStream, target: File) {
        val inside = target.canonicalPath + File.separator
        ZipInputStream(source.buffered(1 shl 16)).use { zip ->
            val made = HashSet<File>()
            while (true) {
                val entry = zip.nextEntry ?: break
                val file = File(target, entry.name)
                require(file.canonicalPath.startsWith(inside)) { entry.name }
                if (entry.isDirectory) continue
                file.parentFile!!.let { if (made.add(it)) it.mkdirs() }
                file.outputStream().use { zip.copyTo(it, 1 shl 16) }
            }
        }
    }
}
