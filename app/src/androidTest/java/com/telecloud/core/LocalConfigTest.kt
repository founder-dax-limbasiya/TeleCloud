package com.telecloud.core

import android.net.Uri
import android.os.Bundle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class LocalConfigTest {
    @Test fun offlineRoundTripAndAccessControls() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val uri = Uri.parse("content://"+context.packageName+".localconfig")
        val store = ProjectStore(context)
        val secret = ApiKeyFactory.generate()
        val other = ApiKeyFactory.generate()
        fun project(name:String, token:String) = TeleProject(
            UUID.randomUUID().toString(),name,"",0L,
            listOf(ApiCredential(UUID.randomUUID().toString(),"Demo",token.take(18),ApiKeyFactory.hash(token),0L)),
            context.packageName
        )
        val a=project("One",secret)
        val b=project("Two",other)
        store.change { listOf(a,b) }
        fun request(method:String,id:String,key:String?,json:String?=null) =
            requireNotNull(context.contentResolver.call(uri,method,id,Bundle().apply {
                if (key!=null) putString("key",key)
                if (json!=null) putString("json",json)
                putString("package","com.untrusted.forgery")
            }))
        fun status(method:String,id:String,key:String?,json:String?=null)=request(method,id,key,json).getString("status")
        val fixture = """{"language":"ગુજરાતી","mode":"compact"}"""
        assertEquals("unauthorized",status("get.v1",a.id,null))
        assertEquals("unauthorized",status("put.v1",a.id,other,fixture))
        assertEquals("unauthorized",status("get.v1",b.id,secret))
        assertEquals("not_found",status("get.v1",a.id,secret))
        assertEquals("invalid_json",status("put.v1",a.id,secret,"[]"))
        assertEquals("invalid_json",status("put.v1",a.id,secret,"{}{}"))
        assertEquals("too_large",status("put.v1",a.id,secret,"અ".repeat(3000)))
        assertEquals("ok",status("put.v1",a.id,secret,fixture))
        assertEquals(fixture,request("get.v1",a.id,secret).getString("json"))
        assertEquals("not_found",status("get.v1",b.id,other))
        assertTrue("Settings must be encrypted in storage",
            !context.getSharedPreferences("telecloud_secure",0).getString("local_config_v1_"+a.id,"")!!.contains("compact"))
        assertEquals("unsupported",status("dispatch",a.id,secret))
        store.change { listOf(a.copy(localClientPackage="com.untrusted.forgery"),b) }
        assertEquals("unauthorized",status("get.v1",a.id,secret))
        store.change { listOf(a.copy(localClientPackage=""),b) }
        assertEquals("unauthorized",status("get.v1",a.id,secret))
        store.change { listOf(a.copy(keys=emptyList()),b) }
        assertEquals("unauthorized",status("get.v1",a.id,secret))
        store.change { listOf(a,b) }
        assertEquals("ok",status("delete.v1",a.id,secret))
        assertEquals("not_found",status("get.v1",a.id,secret))
    }
}
