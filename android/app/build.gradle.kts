plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.modelstudio"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.modelstudio"
        minSdk = 26
        targetSdk = 35
        versionCode = 11
        versionName = "1.3.8"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    // assets 里的 pmx/png 不要压缩（WebView 里要按原样读）
    androidResources {
        noCompress += listOf("pmx", "pmd", "moc3", "png", "wasm")
    }

    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module")
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-ktx:1.13.1")
}
