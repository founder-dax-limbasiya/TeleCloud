package com.telecloud.core

import androidx.test.ext.junit.runners.AndroidJUnit4
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class TelegramTransportTest {
    private val token="123456:"+"Q".repeat(35)
    private val privateId="123456"
    private val channelId="-1001234567890"
    private val now=2_000L

    private fun fixture(run:(MockWebServer,TelegramHttpClient)->Unit) {
        val cert=HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        val serverTls=HandshakeCertificates.Builder().heldCertificate(cert).build()
        val clientTls=HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        MockWebServer().use { server ->
            server.useHttps(serverTls.sslSocketFactory(),false)
            server.start()
            val client=OkHttpClient.Builder()
                .sslSocketFactory(clientTls.sslSocketFactory(),clientTls.trustManager)
                .retryOnConnectionFailure(false).callTimeout(5,TimeUnit.SECONDS).build()
            run(server,TelegramHttpClient(server.url("/").toString(),client))
        }
    }

    private fun success(result:Any) = MockResponse().setHeader("Content-Type","application/json")
        .setBody(JSONObject().put("ok",true).put("result",result).toString())

    private fun update(id:Long,chat:String=privateId,type:String="private",field:String="message",age:Long=0) =
        JSONObject().put("update_id",id).put(field,JSONObject()
            .put("chat",JSONObject().put("id",chat.toLong()).put("type",type))
            .put("from",JSONObject().put("id",chat.toLong()).put("is_bot",false))
            .put("date",now-age).put("text","/tc notify FrameFlow"))

    @Test fun verifiedPrivateCommandPostsOneStatusAndRepliesWithoutReplaying() = fixture { server,api ->
        server.enqueue(success(JSONObject().put("username","telecloud_fixture_bot")))
        server.enqueue(success(JSONObject().put("id",privateId.toLong()).put("type","private")))
        server.enqueue(success(JSONArray()
            .put(update(11,channelId,"channel","channel_post"))
            .put(update(12,"998877"))
            .put(update(13,age=601))
            .put(update(14))
            .put(update(14))))
        server.enqueue(success(JSONObject().put("id",channelId.toLong()).put("type","channel")))
        server.enqueue(success(JSONObject().put("message_id",98)))
        server.enqueue(success(JSONObject().put("message_id",99)))

        assertTrue(api.verify(TelegramConnection(token,privateId)).endsWith("Private chat verified"))
        val messages=api.getUpdates(token,11).getJSONArray("result")
        var offset=11L
        var dispatches=0
        val committed=mutableListOf<Long>()
        TelegramBatch.process(messages,privateId,now,{offset},{true},{ id -> committed+=id;offset=id+1 }) { id,command ->
            assertEquals(14L,id)
            assertEquals(listOf(11L,12L,13L,14L),committed)
            assertEquals("notify",command.name)
            val status=ProjectChannel.send(api,token,channelId,command.arguments,false)
            assertEquals(ChannelDelivery.SENT,status)
            api.sendMessage(token,privateId,status.description)
            dispatches++
        }
        assertEquals(1,dispatches)
        assertEquals(15L,offset)
        assertEquals(6,server.requestCount)
        val expected=listOf("getMe","getChat","getUpdates","getChat","sendMessage","sendMessage")
        val requests=expected.map { method ->
            requireNotNull(server.takeRequest(3,TimeUnit.SECONDS)).also { r ->
                assertEquals("/bot"+token+"/"+method,r.requestUrl!!.encodedPath)
            }
        }
        assertEquals("11",requests[2].requestUrl!!.queryParameter("offset"))
        assertTrue(requests[3].body.readUtf8().contains("chat_id="+channelId))
        assertTrue(requests[4].body.readUtf8().contains("chat_id="+channelId))
        assertTrue(requests[5].body.readUtf8().contains("chat_id="+privateId))
    }

    @Test fun realHttp429PreservesWaitAndPublicChannelNeverReceivesStatus() = fixture { server,api ->
        server.enqueue(MockResponse().setResponseCode(429).setBody(
            """{"ok":false,"error_code":429,"parameters":{"retry_after":73}}"""))
        val failure=runCatching { api.getUpdates(token,0) }.exceptionOrNull() as TelegramFailure
        assertEquals(73L,WorkerRetry.waitSeconds(failure,0))
        server.enqueue(success(JSONObject().put("id",channelId.toLong()).put("type","channel")
            .put("active_usernames",JSONArray().put("public_fixture"))))
        assertEquals(ChannelDelivery.NOT_PRIVATE,ProjectChannel.send(api,token,channelId,"FrameFlow",false))
        assertEquals(2,server.requestCount)
    }
}
