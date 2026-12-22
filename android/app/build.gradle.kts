plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

android {
    namespace = "fj.kaitech.drivo"
    compileSdk = 35

    defaultConfig {
        applicationId = "fj.kaitech.drivo"
        minSdk = 26
        targetSdk = 35
        // Play needs a higher versionCode for every upload; CI passes the run number.
        versionCode = (project.findProperty("drivo.versionCode") as String?)?.toInt() ?: 1
        versionName = (project.findProperty("drivo.versionName") as String?) ?: "1.0.0"
        // Set in ~/.gradle/gradle.properties or CI secrets, never in the repository.
        buildConfigField("String", "SUPABASE_URL", "\"${project.findProperty("drivo.supabaseUrl") ?: "http://10.0.2.2:54321"}\"")
        buildConfigField("String", "SUPABASE_KEY", "\"${project.findProperty("drivo.supabaseKey") ?: ""}\"")
        buildConfigField("String", "DRIVO_WEB_URL", "\"${project.findProperty("drivo.webUrl") ?: "http://10.0.2.2:3000"}\"")
        buildConfigField("String", "MAP_STYLE_URL", "\"${project.findProperty("drivo.mapStyleUrl") ?: "https://tiles.openfreemap.org/styles/liberty"}\"")
        // -Pdrivo.abis=arm64-v8a builds a smaller APK for modern phones only.
        (project.findProperty("drivo.abis") as String?)?.let { ndk { abiFilters += it.split(",") } }
    }

    // The Play upload key: passed by CI from GitHub secrets, never kept in the repository.
    val uploadStore = project.findProperty("drivo.uploadStoreFile") as String?
    signingConfigs {
        if (uploadStore != null) {
            create("upload") {
                storeFile = file(uploadStore)
                storePassword = project.findProperty("drivo.uploadStorePassword") as String?
                keyAlias = project.findProperty("drivo.uploadKeyAlias") as String?
                keyPassword = project.findProperty("drivo.uploadKeyPassword") as String?
            }
        }
    }

    buildTypes {
        release {
            // Not shrunk for now: shrinking can strip classes that the Supabase and
            // serialization libraries find at run time, and that only shows on a phone.
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            if (uploadStore != null) signingConfig = signingConfigs.getByName("upload")
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        // Ferrostar needs java.time and friends on older Android versions.
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
    implementation(project(":core"))

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    implementation("androidx.compose.ui:ui-text-google-fonts")
    implementation(libs.activity.compose)
    implementation(libs.navigation.compose)
    implementation(libs.lifecycle.service)
    implementation(libs.lifecycle.viewmodel.compose)

    implementation(libs.room.runtime)
    implementation(libs.room.ktx)
    ksp(libs.room.compiler)
    implementation(libs.work.runtime)

    implementation(libs.play.services.location)
    implementation(libs.maplibre.android)
    implementation(libs.ferrostar.core)
    implementation(libs.ferrostar.maplibreui)
    implementation(libs.ferrostar.composeui)

    implementation(platform(libs.supabase.bom))
    implementation(libs.supabase.auth)
    implementation(libs.supabase.postgrest)
    implementation(libs.supabase.realtime)
    implementation(libs.supabase.storage)
    implementation(libs.ktor.okhttp)
    implementation(libs.serialization.json)
    implementation(libs.browser)
}
