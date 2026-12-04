package com.telecloud.core

import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject

internal data class TelegramConnection(val token:String,val privateChatId:String) {
    companion object {
        private const val STORE="telegram_connection_v1"
        private val tokenFormat=Regex("[1-9][0-9]{4,15}:[A-Za-z0-9_-]{20,120}")
        private val idFormat=Regex("[1-9][0-9]{0,15}")
        fun parse(token:String,chatId:String):TelegramConnection? {
            val t=token.trim()
            val id=chatId.trim()
            if(!tokenFormat.matches(t) || !idFormat.matches(id) ||
                (id.toLongOrNull() ?: return null)>4_503_599_627_370_495L) return null
            return TelegramConnection(t,id)
        }
        fun read(vault:SecureVault):TelegramConnection? {
            val raw=vault.get(STORE)
            if(raw.isNotBlank()) return runCatching {
                val json=JSONObject(raw)
                parse(json.getString("token"),json.getString("chat"))
            }.getOrNull()
            return parse(vault.get("bot_token"),vault.get("allowed_chat_id"))
        }
        fun keep(vault:SecureVault, connection:TelegramConnection) {
            vault.put(STORE,JSONObject().put("token",connection.token).put("chat",connection.privateChatId).toString(),durable=true)
        }
    }
}

internal object TelegramWorkerState {
    val label=MutableStateFlow("Worker stopped")
}

internal data class TelegramCommand(val name:String,val arguments:String) {
    companion object {
        fun from(update:JSONObject,allowedChatId:String,now:Long):TelegramCommand? {
            val message=update.optJSONObject("message") ?: return null
            val chat=message.optJSONObject("chat") ?: return null
            val sender=message.optJSONObject("from") ?: return null
            val sent=message.optLong("date",0)
            if(chat.optString("type")!="private" || chat.optString("id")!=allowedChatId ||
                sender.optString("id")!=allowedChatId || sender.optBoolean("is_bot",true) ||
                sent<now-600L || sent>now+60L) return null
            val parts=message.optString("text").trim().split(Regex("\\s+"),limit=3)
            if(!parts.firstOrNull().equals("/tc",ignoreCase=true)) return null
            return TelegramCommand(parts.getOrNull(1)?.lowercase().orEmpty(),parts.getOrNull(2)?.trim().orEmpty())
        }
    }
}

internal class TelegramFailure(val code:Int,val waitSeconds:Long=0):java.io.IOException("Telegram request rejected")

internal object WorkerRetry {
    fun waitSeconds(failure:TelegramFailure, consecutive:Int):Long? = when(failure.code) {
        401,404,409 -> null
        429 -> failure.waitSeconds.coerceIn(1,86_400)
        else -> (4L shl consecutive.coerceIn(0,4)).coerceAtMost(60)
    }
    fun label(failure:TelegramFailure):String = when(failure.code) {
        401,404 -> "Worker stopped: bot token rejected"
        409 -> "Worker stopped: this bot already has another receiver"
        429 -> "Telegram rate limit: waiting before retrying"
        else -> "Telegram unavailable: reconnecting"
    }
}
