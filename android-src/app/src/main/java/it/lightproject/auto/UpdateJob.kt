package it.lightproject.auto

import android.app.job.JobParameters
import android.app.job.JobService

/** Parte una volta al giorno (verso le 6): cerca la versione nuova, la scarica e avvisa. Poi si riprogramma per domani. */
class UpdateJob : JobService() {
    override fun onStartJob(p: JobParameters): Boolean {
        Thread {
            try { Updater.runCheck(applicationContext) } catch (e: Throwable) { }
            try { Updater.schedule(applicationContext) } catch (e: Throwable) { }
            jobFinished(p, false)
        }.start()
        return true
    }

    override fun onStopJob(p: JobParameters): Boolean = false
}
