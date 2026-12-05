package it.lightproject.auto

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** La conversazione: capisce il comando, lo rilegge, aspetta il sì. */
object Brain {
    private val YES = setOf("sì", "si", "ok", "okay", "salva", "conferma", "confermo", "certo", "va bene", "esatto", "sì salva", "si salva", "sì grazie", "si grazie")
    private val NO = setOf("no", "annulla", "stop", "cancella", "lascia stare", "no grazie", "non salvare")

    private fun clean(t: String) = t.trim().lowercase().trimEnd('.', '!', ',', '?')

    fun converse(ctx: Context, text: String) {
        Notif.addUser(ctx, text)
        val ans = try { handle(ctx, text) } catch (e: Throwable) { "Errore: " + (e.message ?: "sconosciuto") }
        Notif.say(ctx, ans)
    }

    fun handle(ctx: Context, text: String): String {
        val p = Api.prefs(ctx)
        val t = clean(text)
        val choose = p.getString("choose", null)
        if (choose != null) {
            val st = JSONObject(choose)
            if (t in NO) { p.edit().remove("choose").apply(); return "Annullato." }
            val opts = st.getJSONArray("opts")
            val idx = pick(t, opts)
            val actions = st.getJSONArray("actions")
            val i = st.getInt("idx")
            if (idx == null) {
                st.put("tries", st.optInt("tries", 0) + 1)
                if (st.getInt("tries") < 2) {
                    p.edit().putString("choose", st.toString()).apply()
                    return "Non ho capito. " + question(st.optString("client"), opts)
                }
                // dopo due tentativi lascia il rapportino sul cliente
            } else if (idx >= 0) {
                actions.getJSONObject(i).put("job_id", opts.getJSONObject(idx).getString("id"))
            }
            p.edit().remove("choose").apply()
            val c = Api.loadContext(ctx)
            return resolve(ctx, actions, st.optJSONArray("unc") ?: JSONArray(), c, i + 1)
        }
        val pending = p.getString("pending", null)
        if (pending != null) {
            if (t in YES) {
                p.edit().remove("pending").apply()
                return try { Api.saveAll(ctx, JSONArray(pending)) } catch (e: Exception) { "Non sono riuscito a salvare. " + (e.message ?: "") }
            }
            if (t in NO) {
                p.edit().remove("pending").apply()
                return "Annullato."
            }
            p.edit().remove("pending").apply()
        }
        if (!Api.isLogged(ctx)) return "Prima apri l'app Light Project Auto sul telefono e accedi."
        if (t.isEmpty()) return "Non ho sentito niente."
        val c = Api.loadContext(ctx)
        val res = Api.aiCommand(ctx, text.trim(), c)
        val actions = res.optJSONArray("actions") ?: JSONArray()
        val unclear = res.optJSONArray("unclear") ?: JSONArray()
        val unc = (0 until unclear.length()).map { unclear.optString(it) }.filter { it.isNotBlank() }
        if (actions.length() == 0) {
            return "Non ho capito cosa salvare." + (if (unc.isNotEmpty()) " " + unc.joinToString(". ") + "." else "") + " Prova a ridire."
        }
        return resolve(ctx, actions, unclear, c, 0)
    }

    /** Se un rapportino ha il cliente ma non il lavoro e il cliente ha lavori aperti, sceglie o chiede quale. */
    private fun resolve(ctx: Context, actions: JSONArray, unclear: JSONArray, c: Api.Ctx, from: Int): String {
        val p = Api.prefs(ctx)
        for (i in from until actions.length()) {
            val a = actions.getJSONObject(i)
            if (a.optString("type") != "report") continue
            val jid = a.optString("job_id", "").let { if (it == "null") "" else it }
            val cid = a.optString("client_id", "").let { if (it == "null") "" else it }
            if (jid.isNotEmpty() || cid.isEmpty()) continue
            val cn = nameOf(c.clients, cid, "name")
            if (cn.isEmpty()) continue
            val opts = JSONArray()
            for (o in Api.objs(c.jobs)) if (o.optString("client").equals(cn, true))
                opts.put(JSONObject().put("id", o.optString("id")).put("title", o.optString("title")))
            if (opts.length() == 1) {
                a.put("job_id", opts.getJSONObject(0).getString("id"))
            } else if (opts.length() >= 2) {
                val st = JSONObject().put("actions", actions).put("idx", i).put("opts", opts).put("client", cn).put("unc", unclear)
                p.edit().putString("choose", st.toString()).apply()
                return question(cn, opts)
            }
        }
        val unc = (0 until unclear.length()).map { unclear.optString(it) }.filter { it.isNotBlank() }
        p.edit().putString("pending", actions.toString()).apply()
        val sentences = Api.objs(actions).map { describe(it, c) }
        var out = sentences.joinToString(" Poi, ")
        if (unc.isNotEmpty()) out += " Attenzione: " + unc.joinToString(". ") + "."
        return "$out Salvo?"
    }

    private fun question(cn: String, opts: JSONArray): String {
        val titles = (0 until opts.length()).map { opts.getJSONObject(it).optString("title") }
        return "$cn ha più lavori aperti: " + titles.joinToString(", ") + ". Quale? Oppure di' nessuno."
    }

    /** Capisce quale lavoro hai detto: per nome o per numero. Torna -1 se dici nessuno, null se non capisce. */
    private fun pick(t: String, opts: JSONArray): Int? {
        if (t.startsWith("nessun") || t.startsWith("senza") || t == "altro") return -1
        val ord = listOf(listOf("primo", "1", "uno", "prima"), listOf("secondo", "2", "due", "seconda"), listOf("terzo", "3", "tre", "terza"), listOf("quarto", "4", "quattro", "quarta"))
        for ((n, names) in ord.withIndex()) if (n < opts.length() && t in names) return n
        val titles = (0 until opts.length()).map { opts.getJSONObject(it).optString("title").lowercase() }
        titles.indexOfFirst { it == t }.let { if (it >= 0) return it }
        titles.indexOfFirst { it.contains(t) || t.contains(it) }.let { if (it >= 0 && t.length >= 3) return it }
        val words = t.split(" ").filter { it.length >= 4 }
        val hits = titles.withIndex().filter { (_, ti) -> words.any { ti.contains(it) } }
        return if (hits.size == 1) hits[0].index else null
    }

    private fun nameOf(arr: JSONArray, id: String, key: String): String {
        for (o in Api.objs(arr)) if (o.optString("id") == id) return o.optString(key)
        return ""
    }

    private fun hours(m: Int): String {
        val h = m / 60; val r = m % 60
        val hs = if (h == 1) "1 ora" else "$h ore"
        return if (h == 0) "$r minuti" else if (r == 0) hs else "$hs e $r minuti"
    }

    private fun describe(a: JSONObject, c: Api.Ctx): String {
        fun s(k: String): String { val v = a.optString(k, ""); return if (v == "null") "" else v }
        return when (a.optString("type")) {
            "report" -> {
                val jid = s("job_id"); val cid = s("client_id")
                val who = when {
                    jid.isNotEmpty() -> {
                        val jt = nameOf(c.jobs, jid, "title"); val cn = nameOf(c.jobs, jid, "client")
                        "lavoro " + jt + (if (cn.isNotEmpty()) ", cliente $cn" else "")
                    }
                    cid.isNotEmpty() -> "cliente " + nameOf(c.clients, cid, "name")
                    s("new_client_name").isNotEmpty() -> "cliente nuovo " + s("new_client_name")
                    else -> "senza lavoro"
                }
                val ore = if (!a.isNull("minutes") && a.has("minutes")) hours(a.optInt("minutes")) else "senza ore"
                val sum = s("summary").split("\n").map { it.trim().removePrefix("•").trim() }.filter { it.isNotEmpty() }.joinToString(". ")
                val mats = Api.objs(a.optJSONArray("materials") ?: JSONArray()).joinToString(", ") {
                    (if (!it.isNull("qty") && it.has("qty")) formatQty(it.optDouble("qty")) + " " else "") + it.optString("desc")
                }
                "Rapportino, $who, $ore." + (if (sum.isNotEmpty()) " $sum." else "") + (if (mats.isNotEmpty()) " Materiale: $mats." else "")
            }
            "client" -> "Nuovo cliente " + s("name") + (if (s("phone").isNotEmpty()) ", telefono " + s("phone") else "") + (if (s("address").isNotEmpty()) ", " + s("address") else "") + "."
            "job" -> {
                val cn = if (s("client_id").isNotEmpty()) nameOf(c.clients, s("client_id"), "name") else s("new_client_name")
                "Nuovo lavoro " + s("title") + (if (cn.isNotEmpty()) ", cliente $cn" else "") + "."
            }
            "close_job" -> {
                val jt = nameOf(c.jobs, s("job_id"), "title"); val cn = nameOf(c.jobs, s("job_id"), "client")
                "Chiudo il lavoro " + jt + (if (cn.isNotEmpty()) ", cliente $cn" else "") + "."
            }
            "job_note" -> {
                val jt = nameOf(c.jobs, s("job_id"), "title")
                "Nota sul lavoro " + jt + ": " + s("note") + "."
            }
            else -> "Azione non riconosciuta."
        }
    }

    private fun formatQty(d: Double) = if (d == Math.floor(d)) d.toLong().toString() else d.toString()
}
