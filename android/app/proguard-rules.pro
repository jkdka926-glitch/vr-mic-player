# Release builds are not minified in this project. Keep these rules for Ktor and ZXing if minification is enabled later.
-keep class io.ktor.** { *; }
-keep class kotlinx.coroutines.** { *; }
-keep class com.google.zxing.** { *; }
-dontwarn org.slf4j.**
-dontwarn java.lang.management.**
-dontwarn org.conscrypt.**
