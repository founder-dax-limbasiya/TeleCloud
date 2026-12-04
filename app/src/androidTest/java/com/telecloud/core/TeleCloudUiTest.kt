package com.telecloud.core

import android.content.Intent
import android.os.SystemClock
import android.view.WindowInsets
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class TeleCloudUiTest {
    @Test fun projectsTelegramAndKeyboardBackStayInTheApp() {
        val instrument=InstrumentationRegistry.getInstrumentation()
        val ctx=instrument.targetContext
        val device=UiDevice.getInstance(instrument)
        ctx.startActivity(Intent(ctx,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        fun text(value:String)=requireNotNull(device.wait(Until.findObject(By.text(value)),15000)){"Missing "+value}
        fun screenshot(name:String) {
            val folder=File(ctx.filesDir,"design-review")
            check(folder.isDirectory || folder.mkdirs())
            device.waitForIdle()
            assertTrue("Screenshot "+name,device.takeScreenshot(File(folder,name+".png")))
        }
        fun imeVisible():Boolean {
            var visible=false
            instrument.runOnMainSync {
                val current=ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)
                    .filterIsInstance<MainActivity>().firstOrNull()
                visible=current?.window?.decorView?.rootWindowInsets?.isVisible(WindowInsets.Type.ime())==true
            }
            return visible
        }
        fun waitIme(expected:Boolean) {
            val stop=SystemClock.uptimeMillis()+6000
            while(imeVisible()!=expected && SystemClock.uptimeMillis()<stop)SystemClock.sleep(140)
            assertEquals("Keyboard visibility",expected,imeVisible())
        }
        text("New project")
        screenshot("01-home")
        text("New project").click()
        val dialogField=requireNotNull(device.wait(Until.findObjects(By.clazz("android.widget.EditText")),10000)).first()
        dialogField.text="Field test"
        text("Create").click()
        text("Field test").click()
        text("Telegram updates")
        screenshot("02-project")
        text("Back to projects").click()
        text("Projects")
        screenshot("03-projects")
        text("Telegram").click()
        val input=requireNotNull(device.wait(Until.findObjects(By.clazz("android.widget.EditText")),10000)).last()
        input.click()
        waitIme(true)
        screenshot("04-keyboard")
        // Back while the IME is open can leave the same window, which makes pressBack return false.
        device.pressBack()
        waitIme(false)
        assertEquals(ctx.packageName,device.currentPackageName)
        text("Private bot chat ID")
        text("Start worker")
        screenshot("05-telegram")
    }
}
