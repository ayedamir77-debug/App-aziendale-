package it.lightproject.auto

import android.app.Activity
import android.content.Intent
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import java.io.File
import java.util.Locale

/** Voce senza il riconoscimento di Samsung: registra, il server trascrive (Gemini), l'app capisce, rilegge e salva dopo il sì. */
class Rec(private val act: Activity, private val onState: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var mr: MediaRecorder? = null
    private var retry = 0
    var active = false
        private set

    fun start() {
        if (active) return
        active = true
        retry = 0
        onState("Un attimo…")
        ensureTts { say("Dimmi.") { main.postDelayed({ record(false) }, 250) } }
    }

    fun stop() {
        active = false
        stopRecorder()
        try { tts?.stop() } catch (e: Exception) { }
    }

    fun release() {
        stop()
        try { tts?.shutdown() } catch (e: Exception) { }
        tts = null
        ttsReady = false
    }

    @Suppress("UNUSED_PARAMETER")
    fun onResult(requestCode: Int, resultCode: Int, data: Intent?) { }

    private fun finish(msg: String? = null) {
        active = false
        stopRecorder()
        if (msg != null) onState(msg)
    }

    private fun ensureTts(then: () -> Unit) {
        if (ttsReady) { then(); return }
        tts = TextToSpeech(act) { st ->
            main.post {
                if (st == TextToSpeech.SUCCESS) {
                    tts?.language = Locale.ITALIAN
                    try {
                        val best = tts?.voices?.filter { it.locale.language == "it" }
                            ?.maxByOrNull { it.quality * 10 + (if (it.isNetworkConnectionRequired) 3 else 0) + (if (it.name.contains("network")) 2 else 0) + (if (!it.features.contains("notInstalled")) 5 else -50) }
                        if (best != null) tts?.voice = best
                    } catch (e: Exception) { }
                    tts?.setSpeechRate(1.15f)
                    ttsReady = true
                    then()
                } else {
                    active = false
                    onState("La voce del telefono non è disponibile.")
                }
            }
        }
    }

    private fun say(text: String, done: () -> Unit) {
        val t = tts
        if (t == null || !active) { done(); return }
        val id = "u" + System.nanoTime()
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { main.post { if (active) done() } }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { main.post { if (active) done() } }
        })
        t.speak(text, TextToSpeech.QUEUE_FLUSH, null, id)
    }

    private fun stopRecorder() {
        val r = mr ?: return
        mr = null
        try { r.stop() } catch (e: Exception) { }
        try { r.release() } catch (e: Exception) { }
    }

    private fun file() = File(act.cacheDir, "voce.aac")

    /** Registra finché parli; si ferma da sola dopo un po' di silenzio. */
    private fun record(confirm: Boolean) {
        if (!active) return
        Thread { try { Api.loadContext(act.applicationContext) } catch (e: Throwable) { } }.start()
        val f = file()
        f.delete()
        @Suppress("DEPRECATION")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(act) else MediaRecorder()
        try {
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioSamplingRate(16000)
            r.setAudioEncodingBitRate(48000)
            r.setAudioChannels(1)
            r.setOutputFile(f.absolutePath)
            r.prepare()
            r.start()
        } catch (e: Exception) {
            try { r.release() } catch (x: Exception) { }
            finish("Non riesco a registrare. Controlla il permesso del microfono.")
            return
        }
        mr = r
        onState(if (confirm) "Ti ascolto… (sì o no)" else "Ti ascolto… parla pure")
        val t0 = SystemClock.uptimeMillis()
        var floor = 0
        var speech = false
        var lastLoud = t0
        val tick = object : Runnable {
            override fun run() {
                if (!active || mr !== r) return
                val amp = try { r.maxAmplitude } catch (e: Exception) { 0 }
                val now = SystemClock.uptimeMillis()
                if (now - t0 < 600) {
                    if (amp > floor) floor = amp
                } else {
                    val thr = maxOf(2000, floor * 2)
                    if (amp > thr) { speech = true; lastLoud = now }
                    when {
                        speech && now - lastLoud > 1000 -> { send(confirm); return }
                        now - t0 > 30000 -> { send(confirm); return }
                        !speech && now - t0 > 9000 -> { nothing(confirm); return }
                    }
                }
                main.postDelayed(this, 150)
            }
        }
        main.postDelayed(tick, 150)
    }

    private fun nothing(confirm: Boolean) {
        stopRecorder()
        if (retry == 0) { retry = 1; say("Non ho sentito. Riprova.") { main.postDelayed({ record(confirm) }, 250) } }
        else {
            if (confirm) Api.prefs(act).edit().remove("pending").remove("choose").apply()
            say(if (confirm) "Non ho sentito. Annullo." else "Non ho sentito. Lascio stare.") { finish("Non ho sentito niente.") }
        }
    }

    private fun send(confirm: Boolean) {
        stopRecorder()
        onState("Sto capendo…")
        val f = file()
        Thread {
            val text = try {
                if (!f.exists() || f.length() < 1500) "" else Api.transcribe(act.applicationContext, Base64.encodeToString(f.readBytes(), Base64.NO_WRAP))
            } catch (e: Throwable) {
                main.post { if (active) say("Non ci sono riuscito.") { finish("Errore: " + (e.message ?: "sconosciuto")) } }
                return@Thread
            }
            main.post { if (active) process(text, confirm) }
        }.start()
    }

    private fun process(text: String, confirm: Boolean) {
        if (text.isBlank()) { nothing(confirm); return }
        retry = 0
        onState("Hai detto: $text\nSto pensando…")
        Thread {
            val ans = try { Brain.handle(act.applicationContext, text) } catch (e: Throwable) { "Errore: " + (e.message ?: "sconosciuto") }
            main.post {
                if (!active) return@post
                onState("Hai detto: $text\n\n$ans")
                val ask = Api.prefs(act).contains("pending") || Api.prefs(act).contains("choose")
                say(ans) { if (ask) main.postDelayed({ record(true) }, 250) else finish() }
            }
        }.start()
    }
}
