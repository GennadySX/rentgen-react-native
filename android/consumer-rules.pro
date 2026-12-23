-keep class com.google.firebase.messaging.FirebaseMessaging {
    public static com.google.firebase.messaging.FirebaseMessaging getInstance();
    public com.google.android.gms.tasks.Task subscribeToTopic(java.lang.String);
    public com.google.android.gms.tasks.Task unsubscribeFromTopic(java.lang.String);
}
-keep class com.google.android.gms.tasks.Task { public *; }
-keep interface com.google.android.gms.tasks.OnCompleteListener { *; }
