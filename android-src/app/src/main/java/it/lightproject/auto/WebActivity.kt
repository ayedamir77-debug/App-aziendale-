package it.lightproject.auto

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.car.app.connection.CarConnection
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Observer
import org.json.JSONObject
import java.io.File

/** L'app vera: la web app Light Project dentro l'app Android, con aggiornamento automatico e voce in auto. */
class WebActivity : Activity() {
    companion object {
        const val URL = "https://ayedamir77-debug.github.io/App-aziendale-/"
        const val REQ_FILE = 51
        const val REQ_LOC = 52
        const val REQ_NOTIF = 53
    }

    private lateinit var wv: WebView
    private var fileCb: ValueCallback<Array<Uri>>? = null
    private var camFile: File? = null
    private var geoOrigin: String? = null
    private var geoCb: GeolocationPermissions.Callback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        wv = WebView(this)
        val root = FrameLayout(this).apply {
            setBackgroundColor(0xFF02175A.toInt())
            addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        WindowInsetsControllerCompat(window, root).isAppearanceLightStatusBars = false

        val s = wv.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.setGeolocationEnabled(true)
        s.allowFileAccess = false
        s.userAgentString = s.userAgentString + " RapportoApp/" + Updater.installedName(this)
        CookieManager.getInstance().setAcceptCookie(true)

        wv.addJavascriptInterface(Bridge(), "LPNative")
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                val host = u.host ?: ""
                if (u.scheme == "https" && (host == "ayedamir77-debug.github.io" || host.endsWith(".supabase.co"))) return false
                try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (e: Exception) { }
                return true
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(w: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                fileCb?.onReceiveValue(null)
                fileCb = cb
                var cam: Intent? = null
                try {
                    val dir = File(cacheDir, "photos").apply { mkdirs() }
                    val f = File(dir, "foto_" + System.currentTimeMillis() + ".jpg")
                    camFile = f
                    val uri = FileProvider.getUriForFile(this@WebActivity, packageName + ".fileprovider", f)
                    cam = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (e: Exception) { camFile = null }
                val camIntent: Intent? = cam
                val types = p.acceptTypes.filter { it.isNotBlank() }
                val imageOk = types.isEmpty() || types.any { it.startsWith("image") }
                val chooser: Intent = if (p.isCaptureEnabled && camIntent != null && imageOk) camIntent
                else Intent.createChooser(p.createIntent(), "Scegli").apply {
                    if (camIntent != null && imageOk) putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf<android.os.Parcelable>(camIntent))
                }
                return try { startActivityForResult(chooser, REQ_FILE); true } catch (e: Exception) {
                    fileCb?.onReceiveValue(null); fileCb = null; false
                }
            }

            override fun onGeolocationPermissionsShowPrompt(origin: String?, cb: GeolocationPermissions.Callback?) {
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) cb?.invoke(origin, true, false)
                else {
                    geoOrigin = origin; geoCb = cb
                    requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), REQ_LOC)
                }
            }
        }
        wv.setDownloadListener(DownloadListener { url, _, cd, mime, _ -> scarica(url, cd, mime) })

        if (savedInstanceState != null) wv.restoreState(savedInstanceState) else wv.loadUrl(URL)

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF)
        try { Updater.schedule(this) } catch (e: Throwable) { }
        gestisciIntent(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        wv.saveState(outState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        gestisciIntent(intent)
    }

    private fun gestisciIntent(i: Intent?) {
        if (i?.getBooleanExtra("install", false) == true) {
            i.removeExtra("install")
            Updater.installNow(this)
        }
    }

    override fun onResume() {
        super.onResume()
        if (!Updater.checkedRecently(this, 6)) {
            Thread {
                try { Updater.runCheck(applicationContext) } catch (e: Throwable) { }
                runOnUiThread { avvisaWeb() }
            }.start()
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    private fun avvisaWeb() {
        try { wv.evaluateJavascript("window.lpUpdateChanged&&window.lpUpdateChanged()", null) } catch (e: Throwable) { }
    }

    /** Se il telefono è in Android Auto, apre la schermata della voce (dice «Dimmi»). */
    private fun vaiAllaVoceSeInAuto() {
        if (!Api.isLogged(this)) return
        try {
            val lc = CarConnection(applicationContext).type
            lc.observeForever(object : Observer<Int> {
                override fun onChanged(value: Int) {
                    lc.removeObserver(this)
                    if (value == CarConnection.CONNECTION_TYPE_PROJECTION) startActivity(Intent(this@WebActivity, MainActivity::class.java))
                }
            })
        } catch (e: Throwable) { }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (wv.canGoBack()) wv.goBack() else super.onBackPressed()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE) {
            var res: Array<Uri>? = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            if (res == null && resultCode == RESULT_OK) {
                val f = camFile
                if (f != null && f.exists() && f.length() > 0)
                    res = arrayOf(FileProvider.getUriForFile(this, packageName + ".fileprovider", f))
            }
            fileCb?.onReceiveValue(res)
            fileCb = null
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOC) {
            val ok = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            geoCb?.invoke(geoOrigin, ok, false)
            geoCb = null
        }
    }

    // ---------- download di file (PDF, Excel, ...) ----------

    private fun nomeFile(url: String, cd: String?, mime: String?): String {
        var n = URLUtil.guessFileName(url, cd, mime)
        if (n.endsWith(".bin") && !mime.isNullOrEmpty()) {
            val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            if (ext != null) n = n.removeSuffix(".bin") + "." + ext
        }
        return n
    }

    private fun scarica(url: String, cd: String?, mime: String?) {
        val name = nomeFile(url, cd, mime)
        val m = if (mime.isNullOrEmpty()) "application/octet-stream" else mime
        if (url.startsWith("blob:")) {
            val js = "(function(){var x=new XMLHttpRequest();x.open('GET'," + JSONObject.quote(url) + ",true);x.responseType='blob';" +
                "x.onload=function(){var r=new FileReader();r.onloadend=function(){LPNative.saveFile(String(r.result).split(',')[1]," +
                JSONObject.quote(name) + "," + JSONObject.quote(m) + ")};r.readAsDataURL(x.response)};x.send()})()"
            wv.evaluateJavascript(js, null)
        } else if (url.startsWith("http")) {
            try {
                val rq = DownloadManager.Request(Uri.parse(url)).setMimeType(m).setTitle(name)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name)
                (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(rq)
                Toast.makeText(this, "Scarico $name…", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (x: Exception) { }
            }
        }
    }

    private fun salvaFile(bytes: ByteArray, name: String, mime: String) {
        val uri: Uri? = try {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val u = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)
                if (u != null) contentResolver.openOutputStream(u)?.use { it.write(bytes) }
                u
            } else {
                val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)!!.apply { mkdirs() }
                val f = File(dir, name)
                f.writeBytes(bytes)
                FileProvider.getUriForFile(this, packageName + ".fileprovider", f)
            }
        } catch (e: Exception) { null }
        runOnUiThread {
            if (uri == null) { Toast.makeText(this, "Non sono riuscito a salvare $name", Toast.LENGTH_LONG).show(); return@runOnUiThread }
            Toast.makeText(this, "Salvato in Download: $name", Toast.LENGTH_LONG).show()
            try {
                startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (e: Exception) { }
        }
    }

    /** Funzioni che la web app può chiamare (esistono solo dentro l'app Android). */
    inner class Bridge {
        @JavascriptInterface fun version(): String = Updater.installedName(this@WebActivity)
        @JavascriptInterface fun update(): String = Updater.statusJson(this@WebActivity)
        @JavascriptInterface fun install() { runOnUiThread { Updater.installNow(this@WebActivity) } }
        @JavascriptInterface fun checkNow() {
            Thread {
                try { Updater.runCheck(applicationContext) } catch (e: Throwable) { }
                runOnUiThread { avvisaWeb() }
            }.start()
        }
        @JavascriptInterface fun openVoice() { runOnUiThread { startActivity(Intent(this@WebActivity, MainActivity::class.java)) } }
        @JavascriptInterface fun saveFile(b64: String, name: String, mime: String) {
            val bytes = try { Base64.decode(b64, Base64.DEFAULT) } catch (e: Exception) { return }
            salvaFile(bytes, name, mime)
        }
    }
}
