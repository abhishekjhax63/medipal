plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.medipal.emergency"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.medipal.emergency"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"

        // Base URL of the MEDIPAL server that owns the emergency endpoint
        // (POST /api/emergency/incidents). Override per build/flavor to point at
        // your deployment. The app never invents a result when this is
        // unreachable: it queues the emergency and reports it as NOT sent.
        buildConfigField("String", "MEDIPAL_BASE_URL", "\"https://medipal.example.com\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    // Only stable, well-known AndroidX / Material artifacts. No Compose.
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("com.google.android.material:material:1.12.0")

    testImplementation("junit:junit:4.13.2")
}
