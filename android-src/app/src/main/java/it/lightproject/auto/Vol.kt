package it.lightproject.auto

import android.content.Context
import android.media.AudioManager
import android.os.Handler
import android.os.Looper

/** In auto alza il volume multimediale mentre parli con l'app e lo rimette com'era dopo 3 minuti di silenzio. */
object Vol {
    private val h = Handler(Looper.getMainLooper())
    private var restore: Runnable? = null

    fun boost(ctx: Context) {
        try {
            val app = ctx.applicationContext
            val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val sp = app.getSharedPreferences("vol", Context.MODE_PRIVATE)
            if (!sp.contains("orig")) sp.edit().putInt("orig", am.getStreamVolume(AudioManager.STREAM_MUSIC)).apply()
            val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            am.setStreamVolume(AudioManager.STREAM_MUSIC, (max * 0.9).toInt().coerceAtLeast(1), 0)
            restore?.let { h.removeCallbacks(it) }
            val r = Runnable { back(app) }
            restore = r
            h.postDelayed(r, 180_000)
        } catch (e: Throwable) { }
    }

    /** Rimette il volume di prima (anche dopo un riavvio dell'app). */
    fun back(ctx: Context) {
        try {
            val app = ctx.applicationContext
            val sp = app.getSharedPreferences("vol", Context.MODE_PRIVATE)
            if (!sp.contains("orig")) return
            val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.setStreamVolume(AudioManager.STREAM_MUSIC, sp.getInt("orig", 5), 0)
            sp.edit().remove("orig").apply()
        } catch (e: Throwable) { }
    }
}
