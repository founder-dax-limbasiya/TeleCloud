package com.telecloud.core

internal interface ChannelTransport {
    fun isPrivateChannel(token:String,channelId:String):Boolean
    fun sendMessage(token:String,chatId:String,message:String)
}

internal enum class ChannelDelivery(val description:String) {
    SENT("Update sent to the private channel"),
    NO_BOT("Connect your bot in Telegram settings first"),
    NO_CHANNEL("Save a private channel ID in Project details first"),
    NOT_PRIVATE("This destination is not a private channel"),
    CANNOT_CHECK("Could not verify the channel. Check the channel ID and bot permissions."),
    NOT_CONFIRMED("Telegram did not confirm delivery. Check the channel before retrying.")
}

internal object ProjectChannel {
    private val channelPattern=Regex("-[1-9][0-9]{5,15}")
    fun validId(id:String):Boolean=channelPattern.matches(id)

    fun send(transport:ChannelTransport,token:String,channelId:String,project:String,isTest:Boolean):ChannelDelivery {
        if(token.isBlank()) return ChannelDelivery.NO_BOT
        if(!validId(channelId)) return ChannelDelivery.NO_CHANNEL
        val privateDestination=try { transport.isPrivateChannel(token,channelId) }
            catch (_:Exception) { return ChannelDelivery.CANNOT_CHECK }
        if(!privateDestination) return ChannelDelivery.NOT_PRIVATE
        val title=project.map { if(it.isISOControl()) ' ' else it }.joinToString("").trim().take(48)
        val status=if(isTest) "Test notification" else "Phone worker received your command"
        return try {
            transport.sendMessage(token,channelId,"TeleCloud • $title\n$status")
            ChannelDelivery.SENT
        } catch (_:Exception) {
            ChannelDelivery.NOT_CONFIRMED
        }
    }
}

internal object RecentAttempts {
    fun record(previous:String,updateId:Long):String? {
        val ids=previous.split(',').mapNotNull(String::toLongOrNull)
        if(updateId in ids) return null
        return (ids+updateId).takeLast(64).joinToString(",")
    }
}
