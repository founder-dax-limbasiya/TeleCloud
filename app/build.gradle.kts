plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.telecloud.core"
    compileSdk = 35

    defaultConfig {
        val preview = providers.gradleProperty("telecloudPreview").orNull == "true"
        val channelsPreview = providers.gradleProperty("telecloudChannelsPreview").orNull == "true"
        val telegramFinal = providers.gradleProperty("telecloudTelegramFinal").orNull == "true"
        val uiPreview = providers.gradleProperty("telecloudUiPreview").orNull == "true"
        applicationId = when {
            uiPreview -> "com.telecloud.core.ui"
            telegramFinal -> "com.telecloud.core.telegram"
            channelsPreview -> "com.telecloud.core.channelspreview"
            preview -> "com.telecloud.core.localpreview"
            else -> "com.telecloud.core"
        }
        manifestPlaceholders["appName"] = when {
            uiPreview -> "TeleCloud UI Preview"
            telegramFinal -> "TeleCloud Telegram"
            channelsPreview -> "TeleCloud Channels Preview"
            preview -> "TeleCloud Local Preview"
            else -> "TeleCloud"
        }
        minSdk = 26
        targetSdk = 35
        versionCode = 11
        versionName = "1.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }

    buildFeatures {
        compose = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
    androidTestImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    androidTestImplementation("com.squareup.okhttp3:okhttp-tls:4.12.0")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation(platform("androidx.compose:compose-bom:2025.01.00"))
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
