import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.zip.ZipFile

// The phone's logic without Android: the JVM tests build and run it on any computer.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.animalsniffer)
    // The stand-in computer and the English words, shared by the kit's tests and the app's screen tests.
    `java-test-fixtures`
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    api(libs.kotlinx.coroutines.core)
    api(libs.kotlinx.serialization.json)
    api(libs.okhttp)
    implementation(libs.jsch)
    implementation(libs.bouncycastle)
    testFixturesImplementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.sshd.core)
    // Android 10's own calls plus the ones D8 rewrites for it. It follows the app's minSdk: raise both together.
    signature(variantOf(libs.gummy.bears.api29) { artifactType("signature") })
}

// The kit compiles against the JDK, which has calls Android gained later, and Android lint reads only the app module, so
// a call Android 10 lacks built and passed every JVM test, then closed the app on the phone (docs/android-build.md,
// "The Android 10 call check"). The tests and the release check run on a computer and may call what they like.
animalsniffer { defaultTargets("main") }

tasks.test {
    // The kit replays the fixtures the iPhone kit reads, from that kit's folder: hand-recorded ones such as home.json and
    // PhoneIntents.json live only there, and reading the generated ones there too means both kits test the same file.
    systemProperty("infinitary.catalog", rootDir.resolve("../src/shared/i18n/messages/en").absolutePath)
    systemProperty("infinitary.iosFixtures", rootDir.resolve("../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures").absolutePath)
}

// The release build check (docs/android-build.md, "The release build check"): R8 shrinks and renames the kit with the
// release build's rules, and the shrunk kit then reads what a Play build reads. Every other check runs the kit with its
// names kept, so none of them saw a renamed build lose its saved facts' table (#1955).
val releaseCheck: SourceSet = sourceSets.create("releaseCheck")
val releaseShrinker: Configuration = configurations.create("releaseShrinker") { isTransitive = false }
val releaseDefaultRules: Configuration = configurations.create("releaseDefaultRules") { isTransitive = false }

dependencies {
    "releaseCheckImplementation"(project)
    "releaseCheckImplementation"(testFixtures(project))
    releaseShrinker(libs.android.builder)
    releaseDefaultRules(libs.android.gradle)
}

val releaseCheckFolder = layout.buildDirectory.dir("releaseCheck")

// AGP writes proguard-android-optimize.txt, which the app's release build names, from these three files in its jar.
val releaseCheckRules = tasks.register("releaseCheckRules") {
    val agp = releaseDefaultRules
    val written = releaseCheckFolder.map { it.file("proguard-android-optimize.txt") }
    inputs.files(agp)
    outputs.file(written)
    doLast {
        ZipFile(agp.singleFile).use { jar ->
            val parts = listOf("proguard-header.txt", "proguard-optimizations.txt", "proguard-common.txt").map { name ->
                jar.getInputStream(jar.getEntry("com/android/build/gradle/$name")).bufferedReader().readText()
            }
            written.get().asFile.writeText(parts.joinToString("\n"))
        }
    }
}

val releaseCheckJar = tasks.register<Jar>("releaseCheckJar") {
    archiveFileName.set("release-check.jar")
    destinationDirectory.set(releaseCheckFolder)
    from(releaseCheck.output)
}

val releaseCheckShrink = tasks.register<JavaExec>("releaseCheckShrink") {
    val program = files(releaseCheckJar, configurations[releaseCheck.runtimeClasspathConfigurationName])
    val rules = files(releaseCheckRules, rootDir.resolve("app/proguard-rules.pro"), file("src/releaseCheck/keep.pro"))
    val shrunk = releaseCheckFolder.map { it.file("shrunk.jar") }
    inputs.files(program, rules)
    outputs.file(shrunk)
    classpath = releaseShrinker
    mainClass.set("com.android.tools.r8.R8")
    // The app's R8 runs in full mode, its default; --lib takes the JDK in place of android.jar.
    argumentProviders += CommandLineArgumentProvider {
        listOf("--release", "--classfile", "--output", shrunk.get().asFile.path, "--lib", System.getProperty("java.home")) +
            rules.files.flatMap { listOf("--pg-conf", it.path) } + program.files.map { it.path }
    }
}

// The shrunk jar keeps Bouncy Castle's signature files, which no longer match its shrunk classes; Android's packaging
// leaves them out, and a JVM refuses to load the jar with them.
val releaseCheckUnsigned = tasks.register<Jar>("releaseCheckUnsigned") {
    archiveFileName.set("shrunk-unsigned.jar")
    destinationDirectory.set(releaseCheckFolder)
    from(zipTree(releaseCheckShrink.map { it.outputs.files.singleFile })) {
        exclude("META-INF/*.SF", "META-INF/*.RSA", "META-INF/*.DSA", "META-INF/*.EC")
    }
}

val releaseBuildCheck = tasks.register<JavaExec>("releaseBuildCheck") {
    group = "verification"
    description = "Reads recorded saved facts and a board through the kit as R8 shrinks and renames it for release."
    val board = file("src/releaseCheck/fixtures/board-with-saved-wait.json")
    val words = rootDir.resolve("../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneWords.generated.json")
    inputs.files(board, words)
    classpath = files(releaseCheckUnsigned)
    mainClass.set("com.getinfinitary.releasecheck.ReleaseBuildCheck")
    systemProperty("infinitary.catalog", rootDir.resolve("../src/shared/i18n/messages/en").absolutePath)
    args(board.path, words.path)
}

tasks.check { dependsOn(releaseBuildCheck) }
