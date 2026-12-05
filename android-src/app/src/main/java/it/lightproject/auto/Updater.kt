package it.lightproject.auto

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar

/** Aggiornamento dell'app: legge version.json dal sito, scarica l'APK nuovo e chiede di installarlo. */
object Updater {
    const val BASE = "https://ayedamir77-debug.github.io/App-aziendale-/android/"
    private const val CH = "aggiornamenti"
    private const val ID_NOTIF = 3
    private const val JOB_ID = 77

    private fun prefs(ctx: Context) = Api.prefs(ctx)

    @Suppress("DEPRECATION")
    fun installedCode(ctx: Context): Long {
        val pi = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else pi.versionCode.toLong()
    }

    fun installedName(ctx: Context): String =
        try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "" } catch (e: Exception) { "" }

    private fun apkFile(ctx: Context): File = File(File(ctx.filesDir, "update").apply { mkdirs() }, "rapporto.apk")

    @Suppress("DEPRECATION")
    private fun apkCode(ctx: Context, f: File): Long {
        val pi = ctx.packageManager.getPackageArchiveInfo(f.absolutePath, 0) ?: return -1
        if (pi.packageName != ctx.packageName) return -1
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else pi.versionCode.toLong()
    }

    private fun fetchInfo(): JSONObject? {
        return try {
            val c = URL(BASE + "version.json?t=" + System.currentTimeMillis()).openConnection() as HttpURLConnection
            c.connectTimeout = 15000; c.readTimeout = 15000; c.useCaches = false
            if (c.responseCode != 200) null else JSONObject(c.inputStream.bufferedReader().readText())
        } catch (e: Exception) { null }
    }

    /** Guarda sul sito se c'è una versione più nuova e lo ricorda. Torna true se c'è. */
    fun check(ctx: Context): Boolean {
        val info = fetchInfo() ?: return prefs(ctx).getLong("upd_code", 0) > installedCode(ctx)
        val code = info.optLong("code", 0)
        val p = prefs(ctx)
        p.edit().putLong("upd_checked", System.currentTimeMillis()).apply()
        return if (code > installedCode(ctx)) {
            p.edit().putLong("upd_code", code).putString("upd_name", info.optString("name", ""))
                .putString("upd_apk", info.optString("apk", "rapporto.apk")).putString("upd_note", info.optString("note", "")).apply()
            true
        } else {
            p.edit().remove("upd_code").remove("upd_name").remove("upd_apk").remove("upd_note").remove("upd_notified").apply()
            try { apkFile(ctx).delete() } catch (e: Exception) { }
            false
        }
    }

    fun downloadIfNeeded(ctx: Context): Boolean {
        val code = prefs(ctx).getLong("upd_code", 0)
        if (code <= installedCode(ctx)) return false
        val f = apkFile(ctx)
        if (f.exists() && apkCode(ctx, f) == code) return true
        val apk = prefs(ctx).getString("upd_apk", "rapporto.apk") ?: "rapporto.apk"
        return try {
            val tmp = File(f.parentFile, "tmp.apk")
            val c = URL(BASE + apk + "?t=" + System.currentTimeMillis()).openConnection() as HttpURLConnection
            c.connectTimeout = 20000; c.readTimeout = 60000; c.useCaches = false
            if (c.responseCode != 200) return false
            c.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
            if (apkCode(ctx, tmp) != code) { tmp.delete(); return false }
            f.delete()
            tmp.renameTo(f)
        } catch (e: Exception) { false }
    }

    /** Controllo completo: cerca, scarica e (una volta sola per versione) manda la notifica. */
    fun runCheck(ctx: Context): Boolean {
        val avail = check(ctx)
        if (avail && downloadIfNeeded(ctx)) {
            val code = prefs(ctx).getLong("upd_code", 0)
            if (prefs(ctx).getLong("upd_notified", 0) != code) {
                notifyReady(ctx)
                prefs(ctx).edit().putLong("upd_notified", code).apply()
            }
        }
        return avail
    }

    private fun notifyReady(ctx: Context) {
        try {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(NotificationChannel(CH, "Aggiornamenti dell'app", NotificationManager.IMPORTANCE_DEFAULT))
            val i = Intent(ctx, WebActivity::class.java).putExtra("install", true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val pi = PendingIntent.getActivity(ctx, 3, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val name = prefs(ctx).getString("upd_name", "") ?: ""
            val n = NotificationCompat.Builder(ctx, CH).setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Aggiornamento pronto")
                .setContentText("Rapporto $name: tocca per installare")
                .setContentIntent(pi).setAutoCancel(true).build()
            nm.notify(ID_NOTIF, n)
        } catch (e: Throwable) { }
    }

    private fun installIntent(ctx: Context): Intent? {
        val f = apkFile(ctx)
        if (!f.exists()) return null
        val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".fileprovider", f)
        return Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }

    /** Tocco su "Aggiorna": permesso di installare, scarica se serve, apre l'installazione di Android. */
    fun installNow(act: Activity) {
        val ctx = act.applicationContext
        if (prefs(ctx).getLong("upd_code", 0) <= installedCode(ctx)) {
            Toast.makeText(act, "Hai già l'ultima versione", Toast.LENGTH_SHORT).show(); return
        }
        if (Build.VERSION.SDK_INT >= 26 && !act.packageManager.canRequestPackageInstalls()) {
            Toast.makeText(act, "Consenti a Rapporto di installare app, poi torna e tocca di nuovo Aggiorna", Toast.LENGTH_LONG).show()
            act.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.packageName)))
            return
        }
        Toast.makeText(act, "Preparo l'aggiornamento…", Toast.LENGTH_SHORT).show()
        Thread {
            val ok = downloadIfNeeded(ctx)
            val i = installIntent(ctx)
            act.runOnUiThread {
                if (ok && i != null) act.startActivity(i)
                else Toast.makeText(act, "Download non riuscito, riprova tra poco", Toast.LENGTH_LONG).show()
            }
        }.start()
    }

    fun statusJson(ctx: Context): String {
        val code = prefs(ctx).getLong("upd_code", 0)
        val avail = code > installedCode(ctx)
        return JSONObject().put("installed", installedName(ctx)).put("available", avail)
            .put("name", prefs(ctx).getString("upd_name", "") ?: "").put("note", prefs(ctx).getString("upd_note", "") ?: "").toString()
    }

    fun checkedRecently(ctx: Context, hours: Int): Boolean =
        System.currentTimeMillis() - prefs(ctx).getLong("upd_checked", 0) < hours * 3600_000L

    /** Programma il prossimo controllo verso le 6 di mattina (Android può spostarlo di un po'). */
    fun schedule(ctx: Context) {
        val now = Calendar.getInstance()
        val t = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 7); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); if (before(now)) add(Calendar.DAY_OF_MONTH, 1) }
        val delay = t.timeInMillis - now.timeInMillis
        val js = ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
        val info = JobInfo.Builder(JOB_ID, ComponentName(ctx, UpdateJob::class.java))
            .setMinimumLatency(delay).setOverrideDeadline(delay + 3 * 3600_000L)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build()
        js.schedule(info)
    }
}
