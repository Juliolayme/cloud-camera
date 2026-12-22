# kotlinx.serialization: keep generated serializers of our DTOs.
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class com.ronganminh.cameracloud.** {
    *** Companion;
}
-keepclasseswithmembers class com.ronganminh.cameracloud.** {
    kotlinx.serialization.KSerializer serializer(...);
}
