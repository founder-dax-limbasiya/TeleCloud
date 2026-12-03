package com.telecloud.core

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import org.json.JSONObject
import org.json.JSONTokener
import java.security.MessageDigest

internal object LocalConfigContract {
    const val MAX_BYTES = 8192
    private val packagePattern = Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+")
    val projectIdPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
    val credentialPattern = Regex("tc_live_[a-zA-Z0-9_-]{43}")
    fun validPackage(value:String):Boolean = value.length <= 160 && packagePattern.matches(value)
}

class LocalConfigProvider : ContentProvider() {
    override fun onCreate():Boolean = true

    override fun call(method:String,arg:String?,extras:Bundle?):Bundle {
        // Android resolves callingPackage from the calling UID. Never trust an app name in extras.
        val caller = callingPackage ?: return result("unauthorized")
        if (arg == null || !LocalConfigContract.projectIdPattern.matches(arg)) return result("unauthorized")
        val secret = try { extras?.getString("key") } catch (_:RuntimeException) { null }
        if (secret == null || !LocalConfigContract.credentialPattern.matches(secret)) return result("unauthorized")
        val app = context ?: return result("unavailable")
        return synchronized(ProjectStore.lock) {
            val project = ProjectStore(app).load().firstOrNull { it.id == arg && it.localClientPackage == caller }
                ?: return@synchronized result("unauthorized")
            val digest = ApiKeyFactory.hash(secret).toByteArray(Charsets.US_ASCII)
            if (project.keys.none { MessageDigest.isEqual(digest,it.hash.toByteArray(Charsets.US_ASCII)) }) {
                return@synchronized result("unauthorized")
            }
            // Only one small document per project. Never pass requests to Telegram or the network.
            val entry = "local_config_v1_" + arg
            val vault = SecureVault(app)
            try {
                when (method) {
                    "get.v1" -> vault.get(entry).let { value ->
                        if (value.isEmpty()) result("not_found") else result("ok",value)
                    }
                    "put.v1" -> {
                        val raw=extras?.getString("json") ?: return@synchronized result("invalid_json")
                        if(raw.length>LocalConfigContract.MAX_BYTES || raw.toByteArray(Charsets.UTF_8).size>LocalConfigContract.MAX_BYTES)
                            return@synchronized result("too_large")
                        val json = try {
                            val tokens = JSONTokener(raw)
                            val value = tokens.nextValue() as? JSONObject ?: return@synchronized result("invalid_json")
                            if (tokens.nextClean()!='\u0000') return@synchronized result("invalid_json")
                            value.toString()
                        } catch (_:Exception) { return@synchronized result("invalid_json") }
                        if(json.toByteArray(Charsets.UTF_8).size>LocalConfigContract.MAX_BYTES)
                            return@synchronized result("too_large")
                        vault.put(entry,json,durable=true)
                        result("ok")
                    }
                    "delete.v1" -> { vault.put(entry,"",durable=true); result("ok") }
                    else -> result("unsupported")
                }
            } catch (_:Exception) {
                result("storage_error")
            }
        }
    }

    private fun result(status:String,json:String?=null):Bundle = Bundle().apply {
        putString("status",status)
        if (json != null) putString("json",json)
    }

    override fun query(uri:Uri, projection:Array<out String>?, selection:String?,
                       selectionArgs:Array<out String>?, sortOrder:String?):Cursor? = unsupported()
    override fun getType(uri:Uri):String? = null
    override fun insert(uri:Uri, values:ContentValues?):Uri? = unsupported()
    override fun delete(uri:Uri, selection:String?, selectionArgs:Array<out String>?):Int = unsupported()
    override fun update(uri:Uri, values:ContentValues?, selection:String?, selectionArgs:Array<out String>?):Int = unsupported()
    private fun unsupported():Nothing = throw UnsupportedOperationException("Use the versioned local config API")
}
