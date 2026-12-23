// MEDIPAL · Smart Emergency SOS · native Android companion (spec §4).
//
// This project is intentionally self-contained. It shares no Gradle state with
// any other part of the repository; everything it needs lives under android/.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "medipal-android"
include(":app")
