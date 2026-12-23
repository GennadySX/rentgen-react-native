package com.rentgen.push

import android.content.Context
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy

internal class TopicStore(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences("dev.rentgen.push", Context.MODE_PRIVATE)

  fun load(): Set<String> = prefs.getStringSet("topics", null)?.toSet() ?: emptySet()

  fun save(topics: Set<String>) = prefs.edit().putStringSet("topics", topics).apply()
}

internal class FirebaseTopics(private val loader: (String) -> Class<*>) {
  fun call(subscribe: Boolean, topic: String, done: (String?) -> Unit): Boolean {
    val messaging = try {
      loader(MESSAGING)
    } catch (_: ClassNotFoundException) {
      return false
    } catch (_: LinkageError) {
      return false
    }
    try {
      val instance = messaging.getMethod("getInstance").invoke(null)
      val name = if (subscribe) "subscribeToTopic" else "unsubscribeFromTopic"
      val task = messaging.getMethod(name, String::class.java).invoke(instance, topic)
      val taskClass = loader(TASK)
      val listenerClass = loader(LISTENER)
      val listener = Proxy.newProxyInstance(listenerClass.classLoader, arrayOf(listenerClass)) { proxy, method, args ->
        when (method.name) {
          "onComplete" -> {
            done(outcome(taskClass, args[0]))
            null
          }
          "equals" -> proxy === args[0]
          "hashCode" -> System.identityHashCode(proxy)
          "toString" -> "RentgenTopicListener"
          else -> null
        }
      }
      taskClass.getMethod("addOnCompleteListener", listenerClass).invoke(task, listener)
    } catch (e: Throwable) {
      done(describe(e))
    }
    return true
  }

  private fun outcome(taskClass: Class<*>, task: Any?): String? = try {
    if (taskClass.getMethod("isSuccessful").invoke(task) == true) null
    else (taskClass.getMethod("getException").invoke(task) as? Throwable)?.toString() ?: "canceled"
  } catch (e: Throwable) {
    describe(e)
  }

  private fun describe(e: Throwable): String = ((e as? InvocationTargetException)?.targetException ?: e).toString()

  companion object {
    const val MESSAGING = "com.google.firebase.messaging.FirebaseMessaging"
    const val TASK = "com.google.android.gms.tasks.Task"
    const val LISTENER = "com.google.android.gms.tasks.OnCompleteListener"
  }
}
