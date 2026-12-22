plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.ronganminh.cameracloud"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.ronganminh.cameracloud"
        minSdk = 26
        targetSdk = 37
        // CI passes its run number so every test build has a higher version (needed to update in place).
        val buildNumber = System.getenv("CC_VERSION_CODE")?.toIntOrNull()
        versionCode = buildNumber ?: 1
        versionName = if (buildNumber != null) "0.1.0.$buildNumber" else "0.1.0"
        buildConfigField("String", "DEFAULT_API_BASE_URL", "\"https://cloud-camera.duckdns.org\"")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // Release signing only when the keystore is supplied (CI secrets or a local keystore.properties that is
    // never committed). Without it, assembleRelease/bundleRelease produce unsigned outputs.
    val ksFile = System.getenv("ANDROID_KEYSTORE_FILE")
    // Test (debug) APKs shared by link are signed with one fixed key (CI secret ANDROID_TEST_KEYSTORE_*), so a newer
    // build installs over the old one. Without it Gradle's per-machine debug key is used.
    val testKsFile = System.getenv("ANDROID_TEST_KEYSTORE_FILE")
    signingConfigs {
        if (!testKsFile.isNullOrBlank()) {
            create("test") {
                storeFile = file(testKsFile)
                storeType = "pkcs12"
                storePassword = System.getenv("ANDROID_TEST_KEYSTORE_PASSWORD")
                keyAlias = "cctest"
                keyPassword = System.getenv("ANDROID_TEST_KEYSTORE_PASSWORD")
            }
        }
        if (!ksFile.isNullOrBlank()) {
            create("release") {
                storeFile = file(ksFile)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        debug {
            // Test builds: automatic library backup starts switched on (the user still grants the permission).
            buildConfigField("boolean", "AUTO_BACKUP_DEFAULT_ON", "true")
            // Test builds update themselves from <server>/download/android (Play handles updates for release).
            buildConfigField("boolean", "SELF_UPDATE", "true")
            if (!testKsFile.isNullOrBlank()) signingConfig = signingConfigs.getByName("test")
        }
        release {
            buildConfigField("boolean", "AUTO_BACKUP_DEFAULT_ON", "false")
            buildConfigField("boolean", "SELF_UPDATE", "false")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (!ksFile.isNullOrBlank()) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    androidResources {
        generateLocaleConfig = true
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
    lint {
        warningsAsErrors = false
        abortOnError = true
        checkReleaseBuilds = true
    }
}

dependencies {
    implementation(project(":media"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.androidx.work.runtime)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.exoplayer.hls)
    implementation(libs.androidx.media3.ui.compose)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)

    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
}
