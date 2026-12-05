package it.lightproject.auto

import android.app.Notification
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.IBinder
import androidx.car.app.connection.CarConnection
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Observer

/** Resta in attesa del collegamento ad Android Auto: appena si collega, manda "Dimmi il rapportino". */
class CarService : Service() {
    private var last = 0L
    private var wasConnected = false

    private val mediaReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val st = i.getStringExtra("media_connection_status")
            if (st == "media_connected") onCar()
        }
    }
    private val observer = Observer<Int> { type ->
        val on = type == CarConnection.CONNECTION_TYPE_PROJECTION
        if (on && !wasConnected) onCar()
        wasConnected = on
    }

    private fun onCar() {
        val now = System.currentTimeMillis()
        if (now - last < 120000) return
        last = now
        if (!Api.isLogged(this)) return
        Thread { Notif.say(applicationContext, "Dimmi.") }.start()
    }

    override fun onCreate() {
        super.onCreate()
        Notif.ensureChannels(this)
        val n: Notification = NotificationCompat.Builder(this, Notif.CH_SVC)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Light Project Auto")
            .setContentText("In attesa di Android Auto")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
        startForeground(Notif.ID_SVC, n)
        ContextCompat.registerReceiver(this, mediaReceiver, IntentFilter("com.google.android.gms.car.media.STATUS"), ContextCompat.RECEIVER_EXPORTED)
        try { CarConnection(applicationContext).type.observeForever(observer) } catch (e: Throwable) { /* Android Auto non disponibile */ }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        try { unregisterReceiver(mediaReceiver) } catch (e: Exception) { }
        try { CarConnection(applicationContext).type.removeObserver(observer) } catch (e: Throwable) { }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
