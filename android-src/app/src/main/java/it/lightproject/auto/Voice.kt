package it.lightproject.auto

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** Dice "Dimmi", ascolta con la finestra del microfono di Google, rilegge, ascolta il sì/no e salva. */
class Voice(private val act: Activity, private val onState: (String) -> Unit) {
    companion object { const val REQ = 3 }

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val main = Handler(Looper.getMainLooper())
    private var pendingAttempt = 1
    private var pendingConfirm = false
    var active = false
        private set

    fun start() {
        if (active) return
        active = true
        onState("Un attimo…")
        ensureTts { say("Dimmi.") { listen(1, false) } }
    }

    fun stop() {
        active = false
        try { rec?.destroy() } catch (e: Exception) { }
        rec = null
        try { tts?.stop() } catch (e: Exception) { }
    }

    fun release() {
        stop()
        try { tts?.shutdown() } catch (e: Exception) { }
        tts = null
        ttsReady = false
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
                    tts?.setSpeechRate(1.1f)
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

    private fun finish(msg: String? = null) {
        active = false
        try { rec?.destroy() } catch (e: Exception) { }
        rec = null
        if (msg != null) onState(msg)
    }

    private var rec: SpeechRecognizer? = null

    private fun newRec(): SpeechRecognizer {
        try { rec?.destroy() } catch (e: Exception) { }
        rec = null
        val gc = ComponentName("com.google.android.googlequicksearchbox", "com.google.android.voicesearch.serviceapi.GoogleRecognitionService")
        val n = try { SpeechRecognizer.createSpeechRecognizer(act, gc) } catch (e: Exception) { SpeechRecognizer.createSpeechRecognizer(act) }
        rec = n
        return n
    }

    private fun listen(attempt: Int, confirm: Boolean, tech: Int = 0) {
        if (!active) return
        pendingAttempt = attempt
        pendingConfirm = confirm
        onState(if (confirm) "Ti ascolto: sì o no?" else "Ti ascolto…")
        main.postDelayed({
            if (!active) return@postDelayed
            if (!SpeechRecognizer.isRecognitionAvailable(act)) {
                finish("Il riconoscimento vocale non è disponibile su questo telefono.")
                return@postDelayed
            }
            val r = newRec()
            var partial = ""
            r.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
                override fun onPartialResults(partialResults: Bundle?) {
                    val p = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                    if (p.isNotEmpty()) partial = p
                }
                override fun onError(error: Int) {
                    if (!active) return
                    val nothing = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                    if (nothing && partial.isNotEmpty()) { process(partial); return }
                    if (!nothing && tech < 3) {
                        onState("Un attimo… (codice $error)")
                        listen(attempt, confirm, tech + 1)
                        return
                    }
                    if (!nothing) { finish("Errore del riconoscimento vocale (codice $error)."); return }
                    if (attempt == 1) {
                        say("Non ho sentito. Riprova.") { listen(2, confirm) }
                    } else {
                        if (confirm) Api.prefs(act).edit().remove("pending").remove("choose").apply()
                        say(if (confirm) "Non ho sentito. Annullo." else "Non ho sentito. Lascio stare.") { finish("Non ho sentito niente.") }
                    }
                }
                override fun onResults(results: Bundle?) {
                    if (!active) return
                    val t = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                    val use = if (t.isNotEmpty()) t else partial
                    if (use.isEmpty()) { onError(SpeechRecognizer.ERROR_NO_MATCH); return }
                    process(use)
                }
            })
            val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, if (confirm) RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH else RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "it-IT")
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)
            try { r.startListening(i) } catch (e: Exception) { finish("Errore: " + e.message) }
        }, if (tech > 0) 1500L else 900L)
    }

    /** Non serve più (si usa il riconoscimento diretto): resta per compatibilità. */
    fun onResult(requestCode: Int, resultCode: Int, data: Intent?) {}

    private fun process(text: String) {
        onState("Hai detto: $text\nSto pensando…")
        Thread {
            val ans = try { Brain.handle(act.applicationContext, text) } catch (e: Throwable) { "Errore: " + (e.message ?: "sconosciuto") }
            main.post {
                if (!active) return@post
                onState("Hai detto: $text\n\n$ans")
                val ask = Api.prefs(act).contains("pending") || Api.prefs(act).contains("choose")
                say(ans) { if (ask) listen(1, true) else finish() }
            }
        }.start()
    }
}
