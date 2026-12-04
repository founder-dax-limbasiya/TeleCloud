package com.telecloud.core

import org.json.JSONArray

internal object TelegramBatch {
    fun process(
        updates:JSONArray, allowedChatId:String, now:Long,
        nextOffset:()->Long, keepRunning:()->Boolean, advance:(Long)->Unit,
        dispatch:(Long,TelegramCommand)->Unit
    ) {
        for(index in 0 until updates.length()){
            if(!keepRunning()) return
            val item=updates.optJSONObject(index) ?: continue
            val id=item.optLong("update_id",-1)
            if(id<0 || id==Long.MAX_VALUE || id<nextOffset()) continue
            val command=TelegramCommand.from(item,allowedChatId,now)
            advance(id)
            if(command!=null) dispatch(id,command)
        }
    }
}
