package com.telecloud.core

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException

@RunWith(AndroidJUnit4::class)
class ProjectChannelTest {
    private class Fake : ChannelTransport {
        var privateChannel=true
        var fail=false
        var verificationError=false
        val messages=mutableListOf<Pair<String,String>>()
        override fun isPrivateChannel(token:String,channelId:String):Boolean {
            if(verificationError) throw IOException()
            return privateChannel
        }
        override fun sendMessage(token:String,chatId:String,message:String) {
            if(fail) throw IOException()
            messages+=chatId to message
        }
    }

    @Test fun routesOneUpdateToItsConfiguredChannel() {
        val transport=Fake()
        assertEquals(ChannelDelivery.SENT,ProjectChannel.send(transport,"not-a-real-token","-1001234567890","FrameFlow",false))
        assertEquals(ChannelDelivery.SENT,ProjectChannel.send(transport,"not-a-real-token","-1009876543210","Orbit\nLab",true))
        assertEquals(listOf("-1001234567890","-1009876543210"),transport.messages.map { it.first })
        assertTrue(transport.messages[0].second.contains("FrameFlow\nPhone worker received your command"))
        assertTrue(transport.messages[1].second.contains("Orbit Lab\nTest notification"))
        assertTrue(transport.messages.none { it.second.contains("not-a-real-token") })
    }

    @Test fun noPostForMissingTokenInvalidIdOrNonPrivateDestination() {
        val transport=Fake()
        assertEquals(ChannelDelivery.NO_BOT,ProjectChannel.send(transport,"","-1001234567890","Name",true))
        assertEquals(ChannelDelivery.NO_CHANNEL,ProjectChannel.send(transport,"token","1234567890","Name",true))
        transport.privateChannel=false
        assertEquals(ChannelDelivery.NOT_PRIVATE,ProjectChannel.send(transport,"token","-1001234567890","Name",true))
        transport.verificationError=true
        assertEquals(ChannelDelivery.CANNOT_CHECK,ProjectChannel.send(transport,"token","-1001234567890","Name",true))
        transport.verificationError=false
        transport.privateChannel=true
        transport.fail=true
        assertEquals(ChannelDelivery.NOT_CONFIRMED,ProjectChannel.send(transport,"token","-1001234567890","Name",true))
        assertTrue(transport.messages.isEmpty())
    }

    @Test fun replayIsNotSentTwiceAndHistoryStaysBounded() {
        val persisted=RecentAttempts.record("1,3,7",9)!!
        assertNull(RecentAttempts.record(persisted,9))
        assertEquals("1,3,7,9,2",RecentAttempts.record(persisted,2))
        val long=(1L..64L).joinToString(",")
        assertEquals(64,RecentAttempts.record(long,65)!!.split(",").size)
        assertEquals("2",RecentAttempts.record(long,65)!!.substringBefore(","))
    }
}
