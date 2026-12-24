plugins { id("com.android.application") version "9.5.3" }

// One package per processor type, because the engine makes up nearly all of its size.
val abi = providers.gradleProperty("abi").getOrElse("arm64-v8a")

android {
    namespace = "io.github.zero020.drop"
    compileSdk = 36
    defaultConfig {
        applicationId = "io.github.zero020.drop"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
        ndk { abiFilters += abi }
    }
    sourceSets["main"].jniLibs.directories.add("../../out/app/$abi/lib")
    sourceSets["main"].assets.directories.add("../../out/app/$abi/assets")
    // Android only runs programs that it has unpacked itself.
    packaging { jniLibs { useLegacyPackaging = true; keepDebugSymbols += "**/*.so" } }
    androidResources { noCompress += "zip" }
}
