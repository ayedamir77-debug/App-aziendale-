package it.lightproject.auto

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import org.json.JSONArray
import org.json.JSONObject

/** La notifica "messaggio" che Android Auto legge ad alta voce e a cui si risponde a voce. */
object Notif {
    const val CH = "messaggi"
    const val CH_SVC = "servizio"
    const val KEY_TEXT = "testo"
    const val ACTION_REPLY = "it.lightproject.auto.REPLY"
    const val ACTION_READ = "it.lightproject.auto.READ"
    const val ID = 1
    const val ID_SVC = 2

    fun ensureChannels(ctx: Context) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CH, "Messaggi Light Project", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(CH_SVC, "Controllo Android Auto", NotificationManager.IMPORTANCE_MIN))
    }

    private fun hist(ctx: Context): JSONArray =
        try { JSONArray(Api.prefs(ctx).getString("hist", "[]")) } catch (e: Exception) { JSONArray() }

    private fun add(ctx: Context, text: String, mine: Boolean) {
        val old = hist(ctx)
        val n = JSONArray()
        val start = maxOf(0, old.length() - 5)
        for (i in start until old.length()) n.put(old.get(i))
        n.put(JSONObject().put("t", text).put("me", mine).put("at", System.currentTimeMillis()))
        Api.prefs(ctx).edit().putString("hist", n.toString()).apply()
    }

    fun addUser(ctx: Context, text: String) = add(ctx, text, true)

    /** Aggiunge un messaggio dell'app e mostra la notifica. */
    fun say(ctx: Context, text: String) {
        add(ctx, text, false)
        show(ctx)
    }

    fun show(ctx: Context) {
        ensureChannels(ctx)
        val me = Person.Builder().setName("Io").build()
        val bot = Person.Builder().setKey("lightproject").setName("Light Project").build()
        val style = NotificationCompat.MessagingStyle(me)
        val h = hist(ctx)
        for (i in 0 until h.length()) {
            val o = h.getJSONObject(i)
            style.addMessage(o.getString("t"), o.optLong("at"), if (o.optBoolean("me")) me else bot)
        }
        val replyIntent = Intent(ctx, ReplyReceiver::class.java).setAction(ACTION_REPLY)
        val replyPi = PendingIntent.getBroadcast(ctx, 1, replyIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
        val remote = RemoteInput.Builder(KEY_TEXT).setLabel("Rispondi").build()
        val reply = NotificationCompat.Action.Builder(R.drawable.ic_stat, "Rispondi", replyPi)
            .addRemoteInput(remote)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setShowsUserInterface(false)
            .setAllowGeneratedReplies(false)
            .build()
        val readIntent = Intent(ctx, ReplyReceiver::class.java).setAction(ACTION_READ)
        val readPi = PendingIntent.getBroadcast(ctx, 2, readIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val read = NotificationCompat.Action.Builder(R.drawable.ic_stat, "Segna come letto", readPi)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setShowsUserInterface(false)
            .build()
        val n = NotificationCompat.Builder(ctx, CH)
            .setSmallIcon(R.drawable.ic_stat)
            .setStyle(style)
            .addAction(reply)
            .addAction(read)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOnlyAlertOnce(false)
            .build()
        try { NotificationManagerCompat.from(ctx).notify(ID, n) } catch (e: SecurityException) { /* permesso notifiche negato */ }
    }
}
