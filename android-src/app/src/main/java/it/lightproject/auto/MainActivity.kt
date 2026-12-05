package it.lightproject.auto

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import androidx.car.app.connection.CarConnection
import androidx.core.content.ContextCompat
import androidx.lifecycle.Observer

class MainActivity : Activity() {
    private lateinit var stato: TextView
    private lateinit var esito: TextView
    private var loginViews: List<android.view.View> = emptyList()

    private fun tv(t: String, size: Float = 14f): TextView = TextView(this).apply { text = t; textSize = size; setPadding(0, 12, 0, 6) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true) }
        val pad = (16 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }

        root.addView(tv("🎙️ Nuovo rapporto a voce", 20f))
        root.addView(tv("Versione " + Updater.installedName(this) + " (codice " + Updater.installedCode(this) + ")", 13f))
        val bAgg = Button(this).apply { text = "Cerca aggiornamenti" }
        bAgg.setOnClickListener {
            bAgg.isEnabled = false; esito.text = "Controllo…"
            Thread {
                val nuovo = try { Updater.runCheck(applicationContext) } catch (x: Throwable) { false }
                runOnUiThread { bAgg.isEnabled = true; esito.text = if (nuovo) "Aggiornamento disponibile: tocca Installa aggiornamento." else "Hai l'ultima versione." }
            }.start()
        }
        root.addView(bAgg)
        val bInst = Button(this).apply { text = "Installa aggiornamento" }
        bInst.setOnClickListener { Updater.installNow(this) }
        root.addView(bInst)
        stato = tv("")
        root.addView(stato)

        val email = EditText(this).apply { hint = "Email dell'app Light Project"; inputType = InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS or InputType.TYPE_CLASS_TEXT }
        val pass = EditText(this).apply { hint = "Password"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
        email.setText(Api.prefs(this).getString("email", ""))
        root.addView(email); root.addView(pass)
        val bLogin = Button(this).apply { text = "Accedi" }
        bLogin.setOnClickListener {
            val e = email.text.toString().trim(); val p = pass.text.toString()
            bLogin.isEnabled = false; stato.text = "Accesso in corso…"
            Thread {
                val err = try { Api.login(this, e, p) } catch (x: Exception) { "Errore: " + x.message }
                runOnUiThread { bLogin.isEnabled = true; pass.setText(""); aggiorna(err) }
            }.start()
        }
        root.addView(bLogin)
        loginViews = listOf(email, pass, bLogin)

        val bVoce = Button(this).apply { text = "🎙️ Parla ora" }
        bVoce.setOnClickListener { avviaVoce() }
        root.addView(bVoce)
        val bStop = Button(this).apply { text = "Ferma l'ascolto" }
        bStop.setOnClickListener { voice?.stop(); esito.text = "Fermato." }
        root.addView(bStop)

        root.addView(tv("Android Auto", 16f))
        val sw = Switch(this).apply { text = "Attivo: quando si collega Android Auto parte il messaggio"; isChecked = Api.prefs(this@MainActivity).getBoolean("car_on", false) }
        sw.setOnCheckedChangeListener { _, on ->
            Api.prefs(this).edit().putBoolean("car_on", on).apply()
            if (on) {
                chiediNotifiche()
                ContextCompat.startForegroundService(this, Intent(this, CarService::class.java))
            } else stopService(Intent(this, CarService::class.java))
        }
        root.addView(sw)
        val bProva = Button(this).apply { text = "Invia ora il messaggio di prova" }
        bProva.setOnClickListener { chiediNotifiche(); Thread { Notif.say(applicationContext, "Dimmi.") }.start() }
        root.addView(bProva)

        root.addView(tv("Prova scritta (senza auto)", 16f))
        val cmd = EditText(this).apply { hint = "Es. rapportino da Rossi 8 ore con Daniele"; minLines = 2 }
        root.addView(cmd)
        val bCmd = Button(this).apply { text = "Invia" }
        esito = tv("")
        bCmd.setOnClickListener {
            val t = cmd.text.toString()
            bCmd.isEnabled = false; esito.text = "Sto pensando…"
            Thread {
                val r = try { Brain.handle(this, t) } catch (x: Throwable) { "Errore: " + x.message }
                runOnUiThread { bCmd.isEnabled = true; esito.text = r; cmd.setText("") }
            }.start()
        }
        root.addView(bCmd)
        root.addView(esito)
        root.addView(tv("Se rispondi «sì» nella stessa casella, salva. «No» annulla.", 13f))

        val bOut = Button(this).apply { text = "Esci (cambia utente)" }
        bOut.setOnClickListener { Api.logout(this); aggiorna(null) }
        root.addView(bOut)

        for (i in 0 until root.childCount) (root.getChildAt(i) as? Button)?.textSize = 13f
        val sv = ScrollView(this).apply { addView(root); clipToPadding = false; fitsSystemWindows = false }
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(sv) { v, ins ->
            val b = ins.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom + (24 * resources.displayMetrics.density).toInt())
            ins
        }
        setContentView(sv)
        try {
            val ic = androidx.core.view.WindowInsetsControllerCompat(window, sv)
            ic.isAppearanceLightStatusBars = true
            ic.isAppearanceLightNavigationBars = true
        } catch (e: Throwable) { }
        aggiorna(null)
        voice = Rec(this) { esito.text = it }
        avviaVoce()
    }

    private var voice: Rec? = null

    /** Aperta (anche a voce da Gemini): dice "Dimmi" e ascolta. */
    private fun avviaVoce() {
        if (!Api.isLogged(this)) return
        try {
            val lc = CarConnection(applicationContext).type
            lc.observeForever(object : Observer<Int> {
                override fun onChanged(value: Int) {
                    lc.removeObserver(this)
                    if (value == CarConnection.CONNECTION_TYPE_PROJECTION) {
                        Vol.boost(applicationContext)
                        Notif.say(applicationContext, "Dimmi.")
                        moveTaskToBack(true)
                    } else avviaVoceLocale()
                }
            })
        } catch (e: Throwable) { avviaVoceLocale() }
    }

    private fun avviaVoceLocale() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 2)
            return
        }
        voice?.start()
    }

    /** Aperta da sola: parte l'ascolto solo se il telefono è collegato ad Android Auto. */
    private fun autoSeInAuto() {
        if (!Api.isLogged(this)) return
        try {
            val lc = CarConnection(applicationContext).type
            lc.observeForever(object : Observer<Int> {
                override fun onChanged(value: Int) {
                    lc.removeObserver(this)
                    if (value == CarConnection.CONNECTION_TYPE_PROJECTION) avviaVoce()
                }
            })
        } catch (e: Throwable) { }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        avviaVoce()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 2 && grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) voice?.start()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        voice?.onResult(requestCode, resultCode, data)
    }

    override fun onDestroy() {
        voice?.release()
        super.onDestroy()
    }

    private fun aggiorna(err: String?) {
        stato.text = err ?: if (Api.isLogged(this)) "Collegato come " + Api.prefs(this).getString("name", "") else "Non collegato"
        val vis = if (Api.isLogged(this)) android.view.View.GONE else android.view.View.VISIBLE
        loginViews.forEach { it.visibility = vis }
    }

    private fun chiediNotifiche() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }
}
