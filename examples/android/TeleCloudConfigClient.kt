import android.content.Context
import android.net.Uri
import android.os.Bundle

/** Copy into a client app and run calls on a background dispatcher. */
class TeleCloudConfigClient(
    private val context: Context,
    private val projectId: String,
    private val key: String,
    authority: String = "com.telecloud.core.localpreview.localconfig"
) {
    private val uri = Uri.parse("content://"+authority)
    data class Reply(val status:String, val json:String?=null)

    fun get() = invoke("get.v1")
    fun put(json:String) = invoke("put.v1",json)
    fun delete() = invoke("delete.v1")

    private fun invoke(method:String,json:String?=null):Reply = try {
        val result=context.contentResolver.call(uri,method,projectId,Bundle().apply {
            putString("key",key)
            if(json!=null) putString("json",json)
        })
        Reply(result?.getString("status") ?: "unavailable",result?.getString("json"))
    } catch (_:IllegalArgumentException) {
        Reply("unavailable")
    } catch (_:SecurityException) {
        Reply("unauthorized")
    }
}
