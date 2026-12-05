package it.lightproject.auto

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalDate

/** Parla con Supabase (lo stesso database dell'app web). */
object Api {
    const val BASE = "https://umnofttnykxbxfrnbwtw.supabase.co"
    const val KEY = "sb_publishable_fuMVp_I1eCypQGGZ9zLhVw_nw8GEvMz"

    class Resp(val code: Int, val body: String)

    fun prefs(ctx: Context) = ctx.getSharedPreferences("lp", Context.MODE_PRIVATE)

    fun http(method: String, path: String, token: String?, body: String?, prefer: String? = null): Resp {
        val c = URL(BASE + path).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 15000
        c.readTimeout = 60000
        c.setRequestProperty("apikey", KEY)
        if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
        c.setRequestProperty("Content-Type", "application/json")
        if (prefer != null) c.setRequestProperty("Prefer", prefer)
        if (body != null) {
            c.doOutput = true
            c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        val code = c.responseCode
        val stream = if (code >= 400) c.errorStream else c.inputStream
        val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        c.disconnect()
        return Resp(code, text)
    }

    private fun saveSession(ctx: Context, j: JSONObject) {
        val exp = System.currentTimeMillis() / 1000 + j.optLong("expires_in", 3600)
        prefs(ctx).edit()
            .putString("access", j.getString("access_token"))
            .putString("refresh", j.getString("refresh_token"))
            .putLong("exp", exp)
            .apply()
    }

    fun isLogged(ctx: Context) = prefs(ctx).getString("refresh", null) != null

    /** Accesso con email e password: salva la sessione e i dati del profilo. */
    fun login(ctx: Context, email: String, password: String): String? {
        val r = http("POST", "/auth/v1/token?grant_type=password", null,
            JSONObject().put("email", email).put("password", password).toString())
        if (r.code != 200) {
            val m = try { JSONObject(r.body).optString("msg", JSONObject(r.body).optString("error_description", "")) } catch (e: Exception) { "" }
            return "Accesso non riuscito" + (if (m.isNotEmpty()) ": $m" else "")
        }
        val j = JSONObject(r.body)
        saveSession(ctx, j)
        val uid = j.getJSONObject("user").getString("id")
        val p = http("GET", "/rest/v1/profiles?id=eq.$uid&select=id,company_id,full_name", j.getString("access_token"), null)
        if (p.code != 200) return "Accesso ok ma non leggo il profilo"
        val arr = JSONArray(p.body)
        if (arr.length() == 0) return "Profilo non trovato"
        val o = arr.getJSONObject(0)
        prefs(ctx).edit()
            .putString("uid", uid)
            .putString("company", o.optString("company_id"))
            .putString("name", o.optString("full_name"))
            .putString("email", email)
            .apply()
        return null
    }

    fun logout(ctx: Context) {
        prefs(ctx).edit().clear().apply()
    }

    fun token(ctx: Context): String? {
        val p = prefs(ctx)
        val acc = p.getString("access", null)
        if (acc != null && System.currentTimeMillis() / 1000 < p.getLong("exp", 0) - 60) return acc
        val rt = p.getString("refresh", null) ?: return null
        val r = http("POST", "/auth/v1/token?grant_type=refresh_token", null,
            JSONObject().put("refresh_token", rt).toString())
        if (r.code != 200) return null
        val j = JSONObject(r.body)
        saveSession(ctx, j)
        return j.getString("access_token")
    }

    private fun need(ctx: Context): String = token(ctx) ?: throw Exception("Non sei collegato: apri l'app e accedi")

    private fun get(ctx: Context, path: String): JSONArray {
        val r = http("GET", path, need(ctx), null)
        if (r.code >= 300) throw Exception("Lettura non riuscita (" + r.code + ")")
        return JSONArray(r.body)
    }

    private fun insert(ctx: Context, table: String, row: JSONObject): JSONObject {
        val r = http("POST", "/rest/v1/$table", need(ctx), row.toString(), "return=representation")
        if (r.code >= 300) throw Exception("Salvataggio non riuscito: " + r.body.take(160))
        return JSONArray(r.body).getJSONObject(0)
    }

    class Ctx(val clients: JSONArray, val jobs: JSONArray, val team: JSONArray)

    @Volatile private var ctxCache: Ctx? = null
    @Volatile private var ctxAt = 0L

    /** Elenchi clienti/lavori/colleghi: tenuti 60 secondi in memoria per rispondere più in fretta. */
    fun loadContext(ctx: Context): Ctx {
        val cached = ctxCache
        if (cached != null && System.currentTimeMillis() - ctxAt < 60_000) return cached
        val fresh = loadContextFresh(ctx)
        ctxCache = fresh; ctxAt = System.currentTimeMillis()
        return fresh
    }

    private fun loadContextFresh(ctx: Context): Ctx {
        val p = prefs(ctx)
        val uid = p.getString("uid", "") ?: ""
        val company = p.getString("company", "") ?: ""
        val clients = JSONArray()
        for (o in objs(get(ctx, "/rest/v1/clients?select=id,name&order=name&limit=300")))
            clients.put(JSONObject().put("id", o.getString("id")).put("name", o.optString("name")))
        val jobs = JSONArray()
        for (o in objs(get(ctx, "/rest/v1/jobs?select=id,title,clients(name)&status=not.in.(done,void)&order=created_at.desc&limit=200"))) {
            val cn = o.optJSONObject("clients")?.optString("name") ?: ""
            jobs.put(JSONObject().put("id", o.getString("id")).put("title", o.optString("title")).put("client", cn))
        }
        val team = JSONArray()
        for (o in objs(get(ctx, "/rest/v1/profiles?select=id,full_name&company_id=eq.$company&status=eq.active&id=neq.$uid")))
            team.put(JSONObject().put("id", o.getString("id")).put("name", o.optString("full_name")))
        return Ctx(clients, jobs, team)
    }

    fun objs(a: JSONArray): List<JSONObject> = (0 until a.length()).map { a.getJSONObject(it) }

    /** Manda la frase all'IA (funzione ai-comando) e torna le azioni capite. */
    fun aiCommand(ctx: Context, text: String, c: Ctx): JSONObject {
        val body = JSONObject()
            .put("text", text)
            .put("today", LocalDate.now().toString())
            .put("me", prefs(ctx).getString("name", "") ?: "")
            .put("clients", c.clients).put("jobs", c.jobs).put("team", c.team)
        var r = http("POST", "/functions/v1/ai-comando", need(ctx), body.toString())
        if (r.code == 401) {
            prefs(ctx).edit().remove("access").remove("exp").apply()
            val t2 = token(ctx)
            if (t2 != null) r = http("POST", "/functions/v1/ai-comando", t2, body.toString())
            if (r.code == 401) {
                prefs(ctx).edit().remove("access").remove("refresh").remove("exp").apply()
                throw Exception("Accesso scaduto: apri l'app Rapporto e accedi di nuovo")
            }
        }
        val j = try { JSONObject(r.body) } catch (e: Exception) { throw Exception("Risposta non valida dal server") }
        if (r.code >= 300) throw Exception(j.optString("error", "Errore " + r.code))
        return j
    }

    /** Manda la registrazione (AAC, in base64) al server, che la trascrive con Gemini. */
    fun transcribe(ctx: Context, b64: String): String {
        val body = JSONObject().put("audio", b64).put("mime", "audio/aac").toString()
        var r = http("POST", "/functions/v1/ai-comando", need(ctx), body)
        if (r.code == 401) {
            prefs(ctx).edit().remove("access").remove("exp").apply()
            val t2 = token(ctx)
            if (t2 != null) r = http("POST", "/functions/v1/ai-comando", t2, body)
            if (r.code == 401) {
                prefs(ctx).edit().remove("access").remove("refresh").remove("exp").apply()
                throw Exception("Accesso scaduto: apri l'app Rapporto e accedi di nuovo")
            }
        }
        val j = try { JSONObject(r.body) } catch (e: Exception) { throw Exception("Risposta non valida dal server") }
        if (r.code >= 300) throw Exception(j.optString("error", "Errore " + r.code))
        return j.optString("text", "").trim()
    }

    // ---------- salvataggio ----------

    fun saveAll(ctx: Context, actions: JSONArray): String {
        ctxCache = null
        val p = prefs(ctx)
        val company = p.getString("company", "") ?: ""
        val uid = p.getString("uid", "") ?: ""
        val newClients = HashMap<String, String>()
        var rep = 0; var cli = 0; var job = 0; var closed = 0; var notes = 0

        fun clientFor(a: JSONObject): String? {
            val id = a.optString("client_id", "")
            if (id.isNotEmpty() && id != "null") return id
            val nm = a.optString("new_client_name", "").trim()
            if (nm.isEmpty() || nm == "null") return null
            val k = nm.lowercase()
            newClients[k]?.let { return it }
            val row = JSONObject().put("company_id", company).put("name", nm).put("category", "altro")
            val id2 = insert(ctx, "clients", row).getString("id")
            newClients[k] = id2; cli++
            return id2
        }

        for (a in objs(actions)) {
            when (a.optString("type")) {
                "report" -> {
                    var jobId = a.optString("job_id", "")
                    if (jobId == "null") jobId = ""
                    if (jobId.isEmpty()) {
                        val cid = clientFor(a)
                        if (cid != null) {
                            val ex = objs(get(ctx, "/rest/v1/jobs?select=id,status&client_id=eq.$cid&title=eq." + Uri.encode("Interventi vari") + "&limit=5"))
                                .firstOrNull { it.optString("status") != "void" }
                            jobId = if (ex != null) {
                                if (ex.optString("status") == "done")
                                    http("PATCH", "/rest/v1/jobs?id=eq." + ex.getString("id"), need(ctx), JSONObject().put("status", "doing").toString())
                                ex.getString("id")
                            } else {
                                insert(ctx, "jobs", JSONObject().put("company_id", company).put("client_id", cid)
                                    .put("title", "Interventi vari").put("status", "doing").put("created_by", uid)).getString("id")
                            }
                        }
                    }
                    val row = JSONObject().put("company_id", company).put("user_id", uid)
                    val day = a.optString("day", "")
                    row.put("day", if (day.length >= 10 && day != "null") day.take(10) else LocalDate.now().toString())
                    if (jobId.isNotEmpty()) row.put("job_id", jobId)
                    val sum = a.optString("summary", "")
                    if (sum.isNotEmpty() && sum != "null") row.put("summary", sum)
                    if (!a.isNull("minutes") && a.has("minutes")) row.put("minutes", a.optInt("minutes"))
                    else row.put("minutes", 240) // senza ore dette: mattina 8-12 (prima delle 18) o pomeriggio 14-18, sempre 4 ore
                    val wi = JSONArray(); val seen = HashSet<String>()
                    val given = a.optJSONArray("with_ids") ?: JSONArray()
                    if (given.length() > 0) { wi.put(uid); seen.add(uid) }
                    for (i in 0 until given.length()) { val x = given.optString(i); if (x.isNotEmpty() && x != "null" && seen.add(x)) wi.put(x) }
                    row.put("with_ids", wi)
                    val mats = JSONArray()
                    val ma = a.optJSONArray("materials") ?: JSONArray()
                    for (m in objs(ma)) {
                        val o = JSONObject().put("desc", m.optString("desc")).put("src", if (m.optString("src") == "comprato") "comprato" else "nostro")
                        if (!m.isNull("qty") && m.has("qty")) o.put("qty", m.optDouble("qty"))
                        if (!m.isNull("unit") && m.has("unit")) o.put("unit", m.optString("unit"))
                        mats.put(o)
                    }
                    row.put("materials", mats)
                    insert(ctx, "reports", row); rep++
                }
                "client" -> {
                    val row = JSONObject().put("company_id", company).put("name", a.optString("name"))
                    for (k in listOf("phone", "address")) { val v = a.optString(k, ""); if (v.isNotEmpty() && v != "null") row.put(k, v) }
                    val cat = a.optString("category", "")
                    row.put("category", if (cat.isNotEmpty() && cat != "null") cat else "altro")
                    val nid = insert(ctx, "clients", row).getString("id"); cli++
                    val nk = a.optString("name", "").trim().lowercase()
                    if (nk.isNotEmpty()) newClients[nk] = nid
                }
                "job" -> {
                    val cid = clientFor(a)
                    val row = JSONObject().put("company_id", company).put("created_by", uid)
                        .put("title", a.optString("title"))
                        .put("status", a.optString("status", "todo").let { if (it in listOf("todo", "doing", "done")) it else "todo" })
                    if (cid != null) row.put("client_id", cid)
                    val ad = a.optString("address", "")
                    if (ad.isNotEmpty() && ad != "null") row.put("address", ad)
                    insert(ctx, "jobs", row); job++
                }
                "close_job" -> {
                    val jid = a.optString("job_id", "")
                    if (jid.isNotEmpty() && jid != "null") {
                        http("PATCH", "/rest/v1/jobs?id=eq.$jid", need(ctx), JSONObject().put("status", "done").toString()); closed++
                    }
                }
                "job_note" -> {
                    val jid = a.optString("job_id", ""); val nt = a.optString("note", "").trim()
                    if (jid.isNotEmpty() && jid != "null" && nt.isNotEmpty() && nt != "null") {
                        val old = objs(get(ctx, "/rest/v1/jobs?select=field_notes&id=eq.$jid")).firstOrNull()?.optString("field_notes", "")?.let { if (it == "null") "" else it } ?: ""
                        val nuovo = if (old.isBlank()) "• $nt" else old.trimEnd() + "\n• " + nt
                        http("PATCH", "/rest/v1/jobs?id=eq.$jid", need(ctx), JSONObject().put("field_notes", nuovo).toString()); notes++
                    }
                }
            }
        }
        val parts = ArrayList<String>()
        if (rep > 0) parts.add(if (rep == 1) "un rapportino" else "$rep rapportini")
        if (cli > 0) parts.add(if (cli == 1) "un cliente" else "$cli clienti")
        if (job > 0) parts.add(if (job == 1) "un lavoro" else "$job lavori")
        if (closed > 0) parts.add(if (closed == 1) "un lavoro chiuso" else "$closed lavori chiusi")
        if (notes > 0) parts.add(if (notes == 1) "una nota sul lavoro" else "$notes note sui lavori")
        return "Fatto. Salvato " + parts.joinToString(", ") + "."
    }
}
