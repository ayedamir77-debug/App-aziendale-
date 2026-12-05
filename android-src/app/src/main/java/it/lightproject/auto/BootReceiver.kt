package it.lightproject.auto

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) { try { Updater.schedule(context) } catch (e: Exception) { } }
        if (intent.action == Intent.ACTION_BOOT_COMPLETED && Api.prefs(context).getBoolean("car_on", false)) {
            try { ContextCompat.startForegroundService(context, Intent(context, CarService::class.java)) } catch (e: Exception) { }
        }
    }
}
