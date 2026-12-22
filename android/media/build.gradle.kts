// Pure Kotlin/JVM: fMP4 writer, segment cutting, rotation math, chunk plans. No Android dependency, so it is
// unit-tested on the JVM and reused by the e2e segment tool.
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
}
java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}
kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
dependencies {
    testImplementation(libs.junit)
}
