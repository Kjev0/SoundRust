plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The page script and ad host list are shared with the Windows/Linux builds (../src), copied in at build time.
val shared = rootDir.resolve("../src")
val sharedAssets = layout.buildDirectory.dir("shared-assets")
val copySharedAssets by tasks.registering {
    inputs.files(shared.resolve("inject.js"), shared.resolve("hosts.rs"))
    outputs.dir(sharedAssets)
    doLast {
        val dir = sharedAssets.get().asFile.apply { mkdirs() }
        shared.resolve("inject.js").copyTo(dir.resolve("inject.js"), overwrite = true)
        val hosts = Regex("""^\s*"([^"]+)",""", RegexOption.MULTILINE)
            .findAll(shared.resolve("hosts.rs").readText()).map { it.groupValues[1] }.toList()
        check(hosts.size > 10) { "parsed only ${hosts.size} hosts from hosts.rs" }
        dir.resolve("hosts.txt").writeText(hosts.joinToString("\n"))
    }
}
tasks.named("preBuild") { dependsOn(copySharedAssets) }

android {
    namespace = "dev.soundrust"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.soundrust"
        minSdk = 30 // Android 11+: WindowInsets.Type for edge-to-edge
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    signingConfigs {
        // Fixed key so new versions install over old ones (keeping the login). Sideload-only app, not a store key.
        create("soundrust") {
            storeFile = file("soundrust.keystore")
            storePassword = "soundrust"
            keyAlias = "soundrust"
            keyPassword = "soundrust"
        }
    }
    buildTypes {
        release { signingConfig = signingConfigs.getByName("soundrust") }
        debug { signingConfig = signingConfigs.getByName("soundrust") }
    }
    buildFeatures { buildConfig = true }
    sourceSets.getByName("main").assets.srcDir(sharedAssets)
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
}
