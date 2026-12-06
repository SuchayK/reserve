import java.net.URI
import java.util.zip.ZipFile

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Repo root (the laptop dashboard lives in ../../app, shared with the phone).
val repoRoot = rootDir.parentFile
val webOut = layout.buildDirectory.dir("generated/webAssets")
val debugAssetsOut = layout.buildDirectory.dir("generated/debugAssets")
val jniOut = layout.buildDirectory.dir("generated/sbJniLibs")

// Copy the shared dashboard (ui.html, reps.js, deglitch.js, any other .js) into the APK's assets/web/.
val copyWebUi by tasks.registering(Sync::class) {
    from(File(repoRoot, "app")) {
        include("ui.html", "*.js", "*.css", "*.svg", "assets/**")
        into("web")
    }
    // the committed demo recording, played by the app's Demo mode (no band needed)
    from(File(repoRoot, "app/sessions")) {
        include("demo_curls.jsonl")
        into("demo")
    }
    into(webOut)
}

// Debug builds also carry the recorded raw packets so the decoder can be checked on the phone.
val copyDebugTestData by tasks.registering(Copy::class) {
    from(File(repoRoot, "tests/data")) { include("raw_packets.jsonl") }
    into(debugAssetsOut)
}

// Sensor Bio's raw-packet parser (libdevicedataparserjni.so) comes from their public Android SDK AAR.
// We download the AAR at build time and keep only the parser library, so no vendor binary is committed.
val sbSdkVersion = "4.3.1"
val sbAarUrl = "https://raw.githubusercontent.com/GetSensr-io/mobile_sensorbio_sdk_android_binary/main/" +
    "com/sensorbio/sensorbio-sdk/$sbSdkVersion/sensorbio-sdk-$sbSdkVersion.aar"
val fetchSensorBioParser by tasks.registering {
    val out = jniOut
    val aar = layout.buildDirectory.file("sbsdk/sensorbio-sdk-$sbSdkVersion.aar")
    outputs.dir(out)
    doLast {
        val aarFile = aar.get().asFile
        if (!aarFile.exists()) {
            aarFile.parentFile.mkdirs()
            URI(sbAarUrl).toURL().openStream().use { input -> aarFile.outputStream().use { input.copyTo(it) } }
        }
        val dest = out.get().asFile
        ZipFile(aarFile).use { zip ->
            for (abi in listOf("arm64-v8a", "x86_64")) {
                val e = zip.getEntry("jni/$abi/libdevicedataparserjni.so") ?: error("parser missing for $abi in AAR")
                val f = File(dest, "$abi/libdevicedataparserjni.so")
                f.parentFile.mkdirs()
                zip.getInputStream(e).use { input -> f.outputStream().use { input.copyTo(it) } }
            }
        }
    }
}

android {
    namespace = "com.repsinreserve.reserve"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.repsinreserve.reserve"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    sourceSets {
        getByName("main") {
            assets.srcDir(webOut)
            jniLibs.srcDir(jniOut)
        }
        getByName("debug") {
            assets.srcDir(debugAssetsOut)
        }
    }
}

tasks.named("preBuild") { dependsOn(copyWebUi, copyDebugTestData, fetchSensorBioParser) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
