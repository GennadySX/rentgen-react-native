package com.rentgen.push

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.os.Build
import android.os.Bundle
import org.json.JSONObject
import java.lang.reflect.InvocationTargetException

object PushDelivery {
  const val CHANNEL = "rentgen_push"
  private const val ACTION = "com.google.firebase.MESSAGING_EVENT"
  private const val BASE_SERVICE = "com.google.firebase.messaging.FirebaseMessagingService"
  private const val REMOTE_MESSAGE = "com.google.firebase.messaging.RemoteMessage"

  fun deliver(context: Context, json: String): String {
    val extras = bundle(json)
    val app = context.applicationContext ?: context
    val service = messagingService(app)
    val remoteMessage = remoteMessageClass(app)
    if (service != null && remoteMessage != null) return firebase(app, service, remoteMessage, extras)
    return notify(app, extras)
  }

  private fun bundle(json: String): Bundle {
    val obj = JSONObject(json)
    val out = Bundle()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      val value = obj.opt(key)
      out.putString(key, if (value == null || value == JSONObject.NULL) "" else value.toString())
    }
    return out
  }

  @Suppress("DEPRECATION")
  private fun messagingService(context: Context): String? {
    val intent = Intent(ACTION).setPackage(context.packageName)
    return context.packageManager.queryIntentServices(intent, 0)
      .mapNotNull { it.serviceInfo?.name }
      .firstOrNull { it != BASE_SERVICE }
  }

  private fun remoteMessageClass(context: Context): Class<*>? =
    try {
      Class.forName(REMOTE_MESSAGE, false, context.classLoader)
    } catch (e: Throwable) {
      null
    }

  private fun firebase(context: Context, name: String, remoteMessage: Class<*>, extras: Bundle): String {
    try {
      val cls = Class.forName(name, true, context.classLoader)
      val service = cls.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
      ContextWrapper::class.java.getDeclaredMethod("attachBaseContext", Context::class.java)
        .apply { isAccessible = true }
        .invoke(service, context)
      val message = remoteMessage.getConstructor(Bundle::class.java).newInstance(extras)
      cls.getMethod("onMessageReceived", remoteMessage).invoke(service, message)
    } catch (e: InvocationTargetException) {
      throw e.targetException ?: e
    }
    return "firebase: $name.onMessageReceived"
  }

  private fun notify(context: Context, extras: Bundle): String {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) {
      throw IllegalStateException("Notifications are disabled for this app (POST_NOTIFICATIONS not granted?)")
    }
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "RentGen pushes", NotificationManager.IMPORTANCE_HIGH))
    }
    val title = extras.getString("gcm.notification.title")
    val body = extras.getString("gcm.notification.body")
    val data = Bundle(extras).apply {
      keySet().filter { it.startsWith("gcm.") }.forEach { remove(it) }
    }
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else legacyBuilder(context)
    val icon = context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
    builder.setSmallIcon(icon)
      .setContentTitle(title ?: appLabel(context))
      .setContentText(body ?: data.keySet().joinToString(", ") { "$it=${data.getString(it)}" })
      .setAutoCancel(true)
    builder.setExtras(data)
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { launch ->
      launch.putExtras(data)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
      builder.setContentIntent(PendingIntent.getActivity(context, 0, launch, flags))
    }
    manager.notify((System.currentTimeMillis() and 0x7fffffff).toInt(), builder.build())
    return "local notification (channel $CHANNEL)"
  }

  @Suppress("DEPRECATION")
  private fun legacyBuilder(context: Context): Notification.Builder =
    Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH)

  private fun appLabel(context: Context): String =
    context.applicationInfo.loadLabel(context.packageManager).toString()
}
