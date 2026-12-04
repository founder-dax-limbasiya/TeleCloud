package com.telecloud.core

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Shapes
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.heading
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private val Ink = Color(0xFFF5F4EE)
private val Paper = Color(0xFFFFFDF7)
private val Panel = Color(0xFFEBEEE7)
private val PanelRaised = Paper
private val Accent = Color(0xFF214B3E)
private val OnInk = Color(0xFF202720)
private val Muted = Color(0xFF566258)
private val Line = Color(0xFFCCD5CC)
private val Good = Accent
private val Danger = Color(0xFF90392F)
private val Control = RoundedCornerShape(8.dp)
private val Block = RoundedCornerShape(12.dp)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window,false)
        androidx.core.view.WindowCompat.getInsetsController(window,window.decorView).apply {
            isAppearanceLightStatusBars=true
            isAppearanceLightNavigationBars=true
        }
        setContent {
            val store = remember { ProjectStore(this) }
            val vault = remember { SecureVault(this) }
            TeleCloudApp(store, vault)
        }
    }
}

data class ApiCredential(
    val id: String,
    val label: String,
    val prefix: String,
    val hash: String,
    val createdAt: Long
)

data class TeleProject(
    val id: String,
    val name: String,
    val description: String,
    val createdAt: Long,
    val keys: List<ApiCredential>,
    val localClientPackage: String = "",
    val telegramChannelId: String = ""
)

class ProjectStore(context: Context) {
    companion object { internal val lock = Any() }
    private val prefs = context.getSharedPreferences("telecloud_projects", Context.MODE_PRIVATE)

    fun load(): List<TeleProject> {
        return try {
            val array = JSONArray(prefs.getString("projects", "[]") ?: "[]")
            buildList {
                for (i in 0 until array.length()) {
                    val item = array.getJSONObject(i)
                    val keyArray = item.optJSONArray("keys") ?: JSONArray()
                    val keys = buildList {
                        for (j in 0 until keyArray.length()) {
                            val key = keyArray.getJSONObject(j)
                            add(ApiCredential(
                                id = key.optString("id"),
                                label = key.optString("label"),
                                prefix = key.optString("prefix"),
                                hash = key.optString("hash"),
                                createdAt = key.optLong("createdAt")
                            ))
                        }
                    }
                    add(TeleProject(
                        id = item.optString("id"),
                        name = item.optString("name"),
                        description = item.optString("description"),
                        createdAt = item.optLong("createdAt"),
                        keys = keys,
                        localClientPackage = item.optString("localClientPackage"),
                        telegramChannelId = item.optString("telegramChannelId")
                    ))
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun change(update: (List<TeleProject>) -> List<TeleProject>) = synchronized(lock) {
        save(update(load()))
    }

    private fun save(projects: List<TeleProject>) {
        val array = JSONArray()
        projects.forEach { project ->
            val keyArray = JSONArray()
            project.keys.forEach { key ->
                keyArray.put(JSONObject()
                    .put("id", key.id)
                    .put("label", key.label)
                    .put("prefix", key.prefix)
                    .put("hash", key.hash)
                    .put("createdAt", key.createdAt))
            }
            array.put(JSONObject()
                .put("id", project.id)
                .put("name", project.name)
                .put("description", project.description)
                .put("createdAt", project.createdAt)
                .put("keys", keyArray)
                .put("localClientPackage",project.localClientPackage)
                .put("telegramChannelId",project.telegramChannelId))
        }
        prefs.edit().putString("projects", array.toString()).apply()
    }
}

class SecureVault(context: Context) {
    private val prefs = context.getSharedPreferences("telecloud_secure", Context.MODE_PRIVATE)
    private val alias = "telecloud_android_vault_v1"
    private companion object { val keyLock = Any() }

    private fun encryptionKey(): SecretKey = synchronized(keyLock) {
        val keyStore = KeyStore.getInstance("AndroidKeyStore")
        keyStore.load(null)
        val existing = keyStore.getKey(alias, null) as? SecretKey
        if (existing != null) return@synchronized existing
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build()
        generator.init(spec)
        generator.generateKey()
    }

    fun put(name: String, value: String, durable: Boolean = false) {
        val edit = prefs.edit()
        if (value.isBlank()) {
            edit.remove(name)
            if (durable) check(edit.commit()) else edit.apply()
            return
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, encryptionKey())
        val payload = cipher.iv + cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8))
        edit.putString(name, Base64.encodeToString(payload, Base64.NO_WRAP))
        if (durable) check(edit.commit()) else edit.apply()
    }

    fun get(name: String): String {
        return try {
            val encoded = prefs.getString(name, null) ?: return ""
            val payload = Base64.decode(encoded, Base64.NO_WRAP)
            if (payload.size <= 12) return ""
            val iv = payload.copyOfRange(0, 12)
            val encrypted = payload.copyOfRange(12, payload.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, encryptionKey(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(encrypted), StandardCharsets.UTF_8)
        } catch (_: Exception) {
            ""
        }
    }
}

object ApiKeyFactory {
    fun generate(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return "tc_live_" + Base64.encodeToString(
            bytes,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        )
    }

    fun hash(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { byte -> "%02x".format(byte) }
    }
}

private enum class Tab { HOME, PROJECTS, TELEGRAM }

@Composable
private fun TeleCloudApp(store: ProjectStore, vault: SecureVault) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tab by rememberSaveable { mutableStateOf(Tab.HOME) }
    var projects by remember { mutableStateOf(store.load()) }
    var selectedProjectId by rememberSaveable { mutableStateOf<String?>(null) }
    var showCreate by remember { mutableStateOf(false) }
    var generatedSecret by remember { mutableStateOf<String?>(null) }
    var channelBusy by remember { mutableStateOf(false) }
    var channelFeedback by remember(selectedProjectId) { mutableStateOf("") }
    var statusMessage by remember { mutableStateOf("") }
    var checkingTelegram by remember { mutableStateOf(false) }

    fun refresh() { projects = store.load() }
    fun updateProject(id:String, update:(TeleProject)->TeleProject) {
        store.change { projects -> projects.map { if (it.id == id) update(it) else it } }
        refresh()
    }

    val worker by TelegramWorkerState.label.collectAsState()
    val keyboard=LocalSoftwareKeyboardController.current
    val focus=LocalFocusManager.current
    val keyboardVisible=WindowInsets.ime.getBottom(LocalDensity.current)>0
    MaterialTheme(colorScheme=lightColorScheme(
        primary=Accent,onPrimary=Color.White,primaryContainer=Panel,onPrimaryContainer=OnInk,
        secondary=Accent,secondaryContainer=Panel,onSecondaryContainer=Accent,
        background=Ink,onBackground=OnInk,surface=Paper,onSurface=OnInk,
        onSurfaceVariant=Muted,surfaceVariant=Panel,outline=Muted,outlineVariant=Line,
        error=Danger,surfaceContainer=Panel,surfaceContainerHigh=Paper
    ),shapes=Shapes(small=Control,medium=Block,large=Block,extraLarge=Block)) {
        Surface(modifier=Modifier.fillMaxSize(),color=Ink) {
            Column(modifier=Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
                val selected = projects.firstOrNull { it.id == selectedProjectId }
                BackHandler(keyboardVisible || selected!=null || tab!=Tab.HOME) {
                    when {
                        keyboardVisible -> { keyboard?.hide(); focus.clearFocus() }
                        selected!=null -> selectedProjectId=null
                        else -> tab=Tab.HOME
                    }
                }
                if (selected != null && tab == Tab.PROJECTS) {
                    ProjectDetailScreen(
                        project = selected,
                        onBack = { selectedProjectId = null },
                        onGenerate = { label ->
                            val secret = ApiKeyFactory.generate()
                            val credential = ApiCredential(
                                id = java.util.UUID.randomUUID().toString(),
                                label = label.ifBlank { "Default key" },
                                prefix = secret.take(18),
                                hash = ApiKeyFactory.hash(secret),
                                createdAt = System.currentTimeMillis()
                            )
                            updateProject(selected.id) { it.copy(keys = it.keys + credential) }
                            generatedSecret = secret
                        },
                        onRevoke = { keyId ->
                            updateProject(selected.id) { it.copy(keys = it.keys.filterNot { key -> key.id == keyId }) }
                        },
                        onLocalClient = { name -> updateProject(selected.id) { it.copy(localClientPackage = name) } },
                        channelBusy = channelBusy,
                        channelFeedback = channelFeedback,
                        onChannelChange = { id ->
                            channelFeedback = if (id.isEmpty()) "Channel removed" else "Channel saved. Send a test to check access."
                            updateProject(selected.id) { it.copy(telegramChannelId = id) }
                        },
                        onChannelTest = {
                            scope.launch {
                                channelBusy=true
                                channelFeedback="Checking the private channel…"
                                try {
                                    val result=withContext(Dispatchers.IO) {
                                        val token=TelegramConnection.read(vault)?.token.orEmpty()
                                        if(token.isBlank()) ChannelDelivery.NO_BOT
                                        else ProjectChannel.send(TelegramApi,token,selected.telegramChannelId,selected.name, isTest=true)
                                    }
                                    if(selectedProjectId==selected.id) channelFeedback=result.description
                                } finally { channelBusy=false }
                            }
                        }
                    )
                } else {
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                    when (tab) {
                        Tab.HOME -> DashboardScreen(
                            projects = projects,worker=worker,
                            onOpenTelegram = { tab=Tab.TELEGRAM },
                            onOpenProjects = { tab = Tab.PROJECTS },
                            onCreate = { showCreate = true },
                            onOpenProject = {
                                selectedProjectId = it
                                tab = Tab.PROJECTS
                            }
                        )
                        Tab.PROJECTS -> ProjectsScreen(
                            projects = projects,
                            onCreate = { showCreate = true },
                            onOpenProject = { selectedProjectId = it }
                        )
                        Tab.TELEGRAM -> TelegramScreen(
                            vault=vault,statusMessage=statusMessage,checking=checkingTelegram,
                            onStop={
                                context.stopService(Intent(context,TelegramWorkerService::class.java))
                                statusMessage=""
                            },
                            connect={ connection,startWorker ->
                                if(!checkingTelegram) scope.launch {
                                    checkingTelegram=true
                                    statusMessage="Checking bot and private chat…"
                                    try {
                                        val result=withContext(Dispatchers.IO) {
                                            val verified=TelegramApi.verify(connection)
                                            if(startWorker) TelegramConnection.keep(vault,connection)
                                            verified
                                        }
                                        if(startWorker) {
                                            ContextCompat.startForegroundService(context,Intent(context,TelegramWorkerService::class.java))
                                        }
                                        statusMessage=result
                                    } catch(e:kotlinx.coroutines.CancellationException) { throw e }
                                      catch(e:TelegramFailure) {
                                        statusMessage=when(e.code) {
                                            401,404 -> "Telegram rejected the bot token"
                                            429 -> "Telegram is rate limiting. Try again later."
                                            else -> "Could not verify this private chat. Check the ID and bot DM."
                                        }
                                    } catch(_:Exception) {
                                        statusMessage="Could not connect. Check your internet connection and try again."
                                    } finally { checkingTelegram=false }
                                }
                            }
                        )
                    }
                    }
                    HorizontalDivider(color=Line)
                    NavigationBar(containerColor=Paper, contentColor=OnInk, tonalElevation=0.dp,
                        windowInsets=androidx.compose.foundation.layout.WindowInsets(0,0,0,0)) {
                        NavigationBarItem(
                            selected = tab == Tab.HOME,
                            onClick = { tab = Tab.HOME; selectedProjectId = null },
                            icon = { Icon(Icons.Outlined.Home, contentDescription = null) },
                            label = { Text("Home") }
                        )
                        NavigationBarItem(
                            selected = tab == Tab.PROJECTS,
                            onClick = { tab = Tab.PROJECTS; selectedProjectId = null },
                            icon = { Icon(Icons.Outlined.Folder, contentDescription = null) },
                            label = { Text("Projects") }
                        )
                        NavigationBarItem(
                            selected = tab == Tab.TELEGRAM,
                            onClick = { tab = Tab.TELEGRAM; selectedProjectId = null },
                            icon = { Icon(Icons.Outlined.Send, contentDescription = null) },
                            label = { Text("Telegram") }
                        )
                    }
                }
            }
        }

        if (showCreate) {
            CreateProjectDialog(
                onDismiss = { showCreate = false },
                onCreate = { name, description ->
                    val project = TeleProject(
                        id = java.util.UUID.randomUUID().toString(),
                        name = name.trim(),
                        description = description.trim(),
                        createdAt = System.currentTimeMillis(),
                        keys = emptyList()
                    )
                    store.change { it + project }
                    refresh()
                    showCreate = false
                }
            )
        }

        generatedSecret?.let { secret ->
            AlertDialog(
                onDismissRequest = { generatedSecret = null },
                containerColor = PanelRaised,
                title = { Text("Copy your new API key") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("This secret is shown once. TeleCloud stores only its SHA-256 hash on this device.")
                        Text(secret, color = Good, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            "Use this only with the linked app on this phone. Don’t put it in app source, a build, or Telegram.",
                            color = Muted,
                            fontSize = 12.sp
                        )
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                        val clip=android.content.ClipData.newPlainText("TeleCloud API key",secret)
                        clip.description.extras=android.os.PersistableBundle().apply {
                            putBoolean("android.content.extra.IS_SENSITIVE",true)
                        }
                        clipboard.setPrimaryClip(clip)
                        generatedSecret = null
                    }) { Text("Copy and close") }
                },
                dismissButton = { TextButton(onClick = { generatedSecret = null }) { Text("Close") } }
            )
        }
    }
}

@Composable
private fun ScreenHeader(title:String,subtitle:String,brand:Boolean=false) {
    Row(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=16.dp),
        horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        if(brand) Image(painterResource(R.drawable.telecloud_logo),"TeleCloud app mark",Modifier.size(48.dp))
        Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(4.dp)) {
            Text(title,fontSize=28.sp,lineHeight=34.sp,fontWeight=FontWeight.SemiBold,modifier=Modifier.semantics { heading() })
            Text(subtitle,color=Muted,style=MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun DashboardScreen(
    projects:List<TeleProject>,worker:String,onOpenTelegram:()->Unit,
    onOpenProjects:()->Unit,onCreate:()->Unit,onOpenProject:(String)->Unit
) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("TeleCloud","Projects on this phone",brand=true)
        LazyColumn(Modifier.weight(1f),
            contentPadding=androidx.compose.foundation.layout.PaddingValues(start=20.dp,end=20.dp,bottom=20.dp),
            verticalArrangement=Arrangement.spacedBy(16.dp)) {
            item {
                Button(onClick=onCreate,shape=Control){Text("New project")}
            }
            item {
                Surface(color=Paper,shape=Block,border=androidx.compose.foundation.BorderStroke(1.dp,Line)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
                        Text("Telegram connection",style=MaterialTheme.typography.titleMedium)
                        Text(worker,color=Muted,style=MaterialTheme.typography.bodyMedium)
                        TextButton(onClick=onOpenTelegram){Text("Open Telegram settings")}
                    }
                }
            }
            item {
                Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
                    Text("Recent projects",Modifier.weight(1f),style=MaterialTheme.typography.titleMedium, maxLines=2)
                    if(projects.isNotEmpty()) TextButton(onClick=onOpenProjects){Text("See all")}
                }
            }
            if(projects.isEmpty()) item { EmptyState("No projects yet","Create a project to keep its updates in one place.") }
            else items(projects.takeLast(4).asReversed(),key={it.id}) { project ->
                ProjectCard(project){onOpenProject(project.id)}
            }
        }
    }
}

@Composable
private fun ProjectsScreen(projects:List<TeleProject>,onCreate:()->Unit,onOpenProject:(String)->Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Projects",if(projects.size==1) "1 project on this phone" else "${projects.size} projects on this phone")
        LazyColumn(Modifier.weight(1f),contentPadding=androidx.compose.foundation.layout.PaddingValues(horizontal=20.dp,vertical=8.dp),
            verticalArrangement=Arrangement.spacedBy(12.dp)){
            item{Button(onClick=onCreate,shape=Control){Text("New project")}}
            if(projects.isEmpty())item{EmptyState("No projects yet","Create your first project. You can add Telegram updates later.")}
            else items(projects.asReversed(),key={it.id}){project->ProjectCard(project){onOpenProject(project.id)}}
        }
    }
}

@Composable
private fun ProjectCard(project:TeleProject,onClick:()->Unit) {
    Surface(onClick=onClick,color=Paper,shape=Block,border=androidx.compose.foundation.BorderStroke(1.dp,Line)){
        Column(Modifier.fillMaxWidth().padding(16.dp),verticalArrangement=Arrangement.spacedBy(4.dp)){
            Text(project.name,style=MaterialTheme.typography.titleMedium,maxLines=2,overflow=TextOverflow.Ellipsis)
            if(project.description.isNotBlank())Text(project.description,color=Muted,maxLines=2,overflow=TextOverflow.Ellipsis)
            Text(if(project.telegramChannelId.isBlank()) "No Telegram channel" else "Telegram channel linked",
                color=Muted,style=MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun ProjectDetailScreen(
    project: TeleProject,
    onBack: () -> Unit,
    onGenerate: (String) -> Unit,
    onRevoke: (String) -> Unit,
    onLocalClient: (String) -> Unit,
    channelBusy: Boolean,
    channelFeedback: String,
    onChannelChange: (String) -> Unit,
    onChannelTest: () -> Unit
) {
    var label by rememberSaveable(project.id) {mutableStateOf("")}
    var channelId by rememberSaveable(project.id,project.telegramChannelId) {mutableStateOf(project.telegramChannelId)}
    var clientPackage by rememberSaveable(project.id,project.localClientPackage) {mutableStateOf(project.localClientPackage)}
    var advanced by rememberSaveable(project.id){mutableStateOf(false)}
    var revoke by remember {mutableStateOf<ApiCredential?>(null)}
    Column(Modifier.fillMaxSize()){
        TextButton(onClick=onBack,modifier=Modifier.padding(start=12.dp,top=4.dp)){Text("Back to projects")}
        ScreenHeader(project.name,project.description.ifBlank{"Project settings"})
        HorizontalDivider(color=Line)
        LazyColumn(Modifier.weight(1f),
            contentPadding=androidx.compose.foundation.layout.PaddingValues(horizontal=20.dp,vertical=16.dp),
            verticalArrangement=Arrangement.spacedBy(16.dp)){
            item {
                SectionPanel("Telegram updates","Send this project's status to a private channel."){
                    Text(if(project.telegramChannelId.isBlank()) "No channel connected" else "Channel saved",
                        style=MaterialTheme.typography.bodySmall,color=Muted)
                    OutlinedTextField(value=channelId,onValueChange={channelId=it.take(18)},enabled=!channelBusy,
                        modifier=Modifier.fillMaxWidth(), singleLine=true,label={Text("Private channel ID")},
                        shape=Control,isError=channelId.isNotBlank()&&!ProjectChannel.validId(channelId.trim()))
                    if(channelId.isNotBlank()&&!ProjectChannel.validId(channelId.trim()))
                        Text("A channel ID is a negative number.",style=MaterialTheme.typography.bodySmall,color=Danger)
                    if(channelId.trim()!=project.telegramChannelId || project.telegramChannelId.isBlank()) {
                        Button(enabled=!channelBusy && ProjectChannel.validId(channelId.trim()) && channelId.trim()!=project.telegramChannelId,
                            onClick={onChannelChange(channelId.trim())},shape=Control){Text("Save channel")}
                    } else {
                        Button(enabled=!channelBusy,onClick=onChannelTest,shape=Control){Text("Send test update")}
                    }
                    if(project.telegramChannelId.isNotBlank())TextButton(enabled=!channelBusy,onClick={onChannelChange("")}){
                        Text("Remove channel")
                    }
                    if(channelFeedback.isNotBlank())Text(channelFeedback,color=Muted,style=MaterialTheme.typography.bodyMedium)
                }
            }
            item {
                SectionPanel("Local app access","Optional settings for another app on this phone."){
                    TextButton(onClick={advanced=!advanced}){
                        Text(if(advanced)"Hide local app settings" else "Show local app settings")
                    }
                    if(advanced){
                        Text("Project ID",fontWeight=FontWeight.SemiBold)
                        androidx.compose.foundation.text.selection.SelectionContainer {Text(project.id,color=Accent)}
                        Text(if(project.localClientPackage.isBlank()) "App access is off" else "Linked: "+project.localClientPackage,color=Muted)
                        OutlinedTextField(value=clientPackage,onValueChange={clientPackage=it.take(160)},modifier=Modifier.fillMaxWidth(),
                            label={Text("Android app package")},singleLine=true,shape=Control)
                        OutlinedButton(enabled=LocalConfigContract.validPackage(clientPackage.trim()) && clientPackage.trim()!=project.localClientPackage,
                            onClick={onLocalClient(clientPackage.trim())},shape=Control){Text("Link app")}
                        if(project.localClientPackage.isNotBlank())TextButton(onClick={onLocalClient("")}) {Text("Turn off app access")}
                        HorizontalDivider(color=Line)
                        Text("App keys",style=MaterialTheme.typography.titleMedium)
                        Text("Keys work only on this phone. A new key is shown once.",color=Muted)
                        OutlinedTextField(value=label,onValueChange={label=it.take(48)},modifier=Modifier.fillMaxWidth(),
                            label={Text("Key name (optional)")},singleLine=true,shape=Control)
                        OutlinedButton(onClick={onGenerate(label);label=""},shape=Control){Text("Generate app key")}
                    }
                }
            }
            if(advanced) items(project.keys,key={it.id}) { key ->
                SectionPanel(key.label,key.prefix+"…"){
                    TextButton(onClick={revoke=key}){Text("Revoke key",color=Danger)}
                }
            }
        }
    }
    revoke?.let { key ->
        AlertDialog(onDismissRequest={revoke=null},title={Text("Revoke key?")},
            text={Text("Any app using this key will lose access.")},
            confirmButton={TextButton(onClick={onRevoke(key.id);revoke=null}){Text("Revoke key",color=Danger)}},
            dismissButton={TextButton(onClick={revoke=null}){Text("Cancel")}})
    }
}

@Composable
private fun SectionPanel(title:String,message:String,content:@Composable ()->Unit){
    Surface(color=Paper,shape=Block,border=androidx.compose.foundation.BorderStroke(1.dp,Line)){
        Column(Modifier.fillMaxWidth().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text(title,style=MaterialTheme.typography.titleMedium,modifier=Modifier.semantics { heading() })
            if(message.isNotBlank()) Text(message,color=Muted,style=MaterialTheme.typography.bodyMedium)
            content()
        }
    }
}

@Composable
private fun CreateProjectDialog(onDismiss: () -> Unit, onCreate: (String, String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = PanelRaised,
        title = { Text("Create project") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it.take(48) }, label = { Text("Project name") }, shape=Control, singleLine = true)
                OutlinedTextField(value = description, onValueChange = { description = it.take(160) }, label = { Text("Description (optional)") }, shape=Control)
            }
        },
        confirmButton = {
            TextButton(onClick = { if (name.isNotBlank()) onCreate(name, description) }, enabled = name.isNotBlank()) {
                Text("Create project")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun EmptyState(title:String,message:String) {
    SectionPanel(title,message){}
}

@Composable
private fun TelegramScreen(
    vault:SecureVault,
    statusMessage:String,
    checking:Boolean,
    onStop:()->Unit,
    connect:(TelegramConnection,Boolean)->Unit
) {
    val saved=remember { TelegramConnection.read(vault) }
    var token by remember { mutableStateOf(saved?.token.orEmpty()) }
    var chatId by remember { mutableStateOf(saved?.privateChatId.orEmpty()) }
    val worker by TelegramWorkerState.label.collectAsState()
    val active=!worker.startsWith("Worker stopped")
    val editable=!active && !checking
    val connection=TelegramConnection.parse(token,chatId)

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Telegram connection","Manage this phone from your bot chat")
        LazyColumn(Modifier.weight(1f),
            contentPadding=androidx.compose.foundation.layout.PaddingValues(horizontal=20.dp,vertical=8.dp),
            verticalArrangement=Arrangement.spacedBy(16.dp)){
            item {
                SectionPanel("Phone worker",worker){
                    if(active) OutlinedButton(onClick=onStop,shape=Control){Text("Stop worker")}
                    else {
                        OutlinedTextField(value=token,onValueChange={token=it.take(144)},enabled=editable,
                            modifier=Modifier.fillMaxWidth(),label={Text("Bot token")},
                            visualTransformation=PasswordVisualTransformation(),singleLine=true,shape=Control)
                        OutlinedTextField(value=chatId,onValueChange={chatId=it.take(18)},enabled=editable,
                            modifier=Modifier.fillMaxWidth(),label={Text("Private bot chat ID")},
                            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),singleLine=true,shape=Control)
                        Button(enabled=editable && connection!=null,onClick={connection?.let {connect(it,true)}},shape=Control){
                            Text("Start worker")
                        }
                        TextButton(enabled=editable && connection!=null,onClick={connection?.let {connect(it,false)}}){
                            Text("Check connection")
                        }
                    }
                    if(statusMessage.isNotBlank())Text(statusMessage,color=Muted,style=MaterialTheme.typography.bodyMedium)
                }
            }
            item {
                SectionPanel("Bot commands","Send commands in your private chat with the bot."){
                    CommandRow("/tc ping","Check that the phone responds")
                    CommandRow("/tc projects","List your projects")
                    CommandRow("/tc notify <name>","Send a project update to its private channel")
                }
            }
        }
    }
}

@Composable
private fun CommandRow(command:String,description:String){
    Column(Modifier.fillMaxWidth().padding(vertical=4.dp),verticalArrangement=Arrangement.spacedBy(4.dp)){
        Text(command,color=Accent,fontFamily=androidx.compose.ui.text.font.FontFamily.Monospace,style=MaterialTheme.typography.labelLarge)
        Text(description,color=Muted,style=MaterialTheme.typography.bodyMedium)
    }
}
