package it.lightproject.auto

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput

/** Riceve la risposta detta a voce (o scritta) dalla notifica. */
class ReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Notif.ACTION_REPLY) return
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Notif.KEY_TEXT)?.toString()?.trim().orEmpty()
        val app = context.applicationContext
        if (text.isEmpty()) return
        Vol.boost(app)
        val pr = goAsync()
        Thread {
            try {
                Brain.converse(app, text)
            } catch (e: Throwable) {
                Notif.say(app, "Errore: " + (e.message ?: "sconosciuto"))
            } finally {
                pr.finish()
            }
        }.start()
    }
}
