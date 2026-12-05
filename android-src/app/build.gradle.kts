plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "it.lightproject.auto"
    compileSdk = 35

    defaultConfig {
        applicationId = "it.lightproject.auto"
        minSdk = 26
        targetSdk = 35
        versionCode = (project.findProperty("vCode") as String?)?.toInt() ?: 6
        versionName = (project.findProperty("vName") as String?) ?: "1.6"
    }

    signingConfigs {
        getByName("debug") {
            val ks = System.getenv("KS_FILE")
            if (ks != null) {
                storeFile = file(ks)
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    kotlinOptions {
        jvmTarget = "11"
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation("androidx.car.app:app:1.4.0")
    implementation("androidx.lifecycle:lifecycle-livedata-core:2.8.7")
}
