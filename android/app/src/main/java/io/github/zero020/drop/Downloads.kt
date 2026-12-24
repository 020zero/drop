package io.github.zero020.drop

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap

/** Puts finished files into the phone's Downloads folder. */
object Downloads {
    fun save(context: Context, address: String, name: String): Uri {
        val kind = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
        val store = context.contentResolver
        val entry = store.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, kind)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1) // hidden from other apps until it is complete
        }) ?: error("The Downloads folder did not accept the file")
        try {
            val answer = Engine.request(address)
            check(answer.responseCode == 200) { "The file is no longer there" }
            answer.inputStream.use { source -> store.openOutputStream(entry)!!.use { source.copyTo(it, 1 shl 20) } }
            store.update(entry, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            return entry
        } catch (problem: Exception) {
            store.delete(entry, null, null)
            throw problem
        }
    }
}
