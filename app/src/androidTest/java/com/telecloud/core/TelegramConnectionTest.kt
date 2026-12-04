package com.telecloud.core

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TelegramConnectionTest {
    @Test fun privateChatCredentialsAreValidatedAndStoredTogether() {
        val bot="12345:"+"A".repeat(35)
        assertNull(TelegramConnection.parse(bot,"-1001234567890"))
        assertNull(TelegramConnection.parse(bot+"/test","123456"))
        val valid=TelegramConnection.parse(bot,"123456")!!
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val vault=SecureVault(context)
        TelegramConnection.keep(vault,valid)
        assertEquals(valid,TelegramConnection.read(vault))
        val stored=context.getSharedPreferences("telecloud_secure",0).getString("telegram_connection_v1","")!!
        assertTrue(stored.isNotEmpty())
        assertFalse(stored.contains(bot))
        vault.put("telegram_connection_v1","",durable=true)
    }

    @Test fun rejectsChannelGroupWrongSenderAndStaleReplay() {
        fun update(type:String="private",chat:Long=123456,from:Long=123456,date:Long=2000,
                   field:String="message",bot:Boolean=false,text:String="/tc notify My project")=
            JSONObject().put(field,JSONObject().put("chat",JSONObject().put("type",type).put("id",chat))
                .put("from",JSONObject().put("id",from).put("is_bot",bot))
                .put("date",date).put("text",text))
        fun receive(update:JSONObject)=TelegramCommand.from(update,"123456",2000)
        assertEquals(TelegramCommand("notify","My project"),receive(update()))
        assertNull(receive(update(type="group")))
        assertNull(receive(update(field="channel_post")))
        assertNull(receive(update(from=99)))
        assertNull(receive(update(date=1399)))
        assertNull(receive(update(date=2061)))
        assertNull(receive(update(bot=true)))
        assertNull(receive(update(text="/tc@OtherBot notify My project")))
    }

    @Test fun respectsTelegramRetryAndStopsOnConflictOrBadCredentials() {
        assertEquals(80L,WorkerRetry.waitSeconds(TelegramFailure(429,80),4))
        assertEquals(60L,WorkerRetry.waitSeconds(TelegramFailure(503),8))
        assertNull(WorkerRetry.waitSeconds(TelegramFailure(401),0))
        assertNull(WorkerRetry.waitSeconds(TelegramFailure(409),0))
    }
}
