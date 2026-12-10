package com.rentgen;

import android.app.Activity;
import android.os.Debug;
import android.os.Process;
import android.os.SystemClock;
import android.view.Choreographer;
import android.view.View;
import android.view.ViewGroup;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableMap;

import java.io.BufferedReader;
import java.io.FileReader;

public class RentgenNativeModule extends ReactContextBaseJavaModule implements Choreographer.FrameCallback {
  private boolean running;
  private int frames;
  private int janky;
  private long lastFrameNanos;
  private long windowStartNanos;
  private long lastCpuMs = -1;
  private long lastWallMs;

  public RentgenNativeModule(ReactApplicationContext context) {
    super(context);
  }

  @Override
  public String getName() {
    return "RentgenNative";
  }

  @ReactMethod
  public void start() {
    UiThreadUtil.runOnUiThread(new Runnable() {
      @Override
      public void run() {
        if (running) return;
        running = true;
        frames = 0;
        janky = 0;
        lastFrameNanos = 0;
        windowStartNanos = System.nanoTime();
        Choreographer.getInstance().postFrameCallback(RentgenNativeModule.this);
      }
    });
  }

  @ReactMethod
  public void stop() {
    UiThreadUtil.runOnUiThread(new Runnable() {
      @Override
      public void run() {
        running = false;
        Choreographer.getInstance().removeFrameCallback(RentgenNativeModule.this);
      }
    });
  }

  @Override
  public void invalidate() {
    stop();
    super.invalidate();
  }

  @Override
  public void doFrame(long frameTimeNanos) {
    if (!running) return;
    if (lastFrameNanos > 0 && frameTimeNanos - lastFrameNanos > frameIntervalNanos() * 1.5) janky++;
    lastFrameNanos = frameTimeNanos;
    frames++;
    Choreographer.getInstance().postFrameCallback(this);
  }

  private double refreshRate() {
    try {
      Activity activity = getCurrentActivity();
      if (activity != null) {
        @SuppressWarnings("deprecation")
        float rate = activity.getWindowManager().getDefaultDisplay().getRefreshRate();
        if (rate > 0) return rate;
      }
    } catch (Exception e) {
    }
    return 60;
  }

  private double frameIntervalNanos() {
    return 1_000_000_000.0 / refreshRate();
  }

  @ReactMethod
  public void sample(final Promise promise) {
    final WritableMap out = Arguments.createMap();

    long cpuMs = Process.getElapsedCpuTime();
    long wallMs = SystemClock.elapsedRealtime();
    if (lastCpuMs >= 0 && wallMs > lastWallMs) {
      out.putDouble("cpu", (cpuMs - lastCpuMs) * 100.0 / (wallMs - lastWallMs));
    }
    lastCpuMs = cpuMs;
    lastWallMs = wallMs;

    Debug.MemoryInfo memory = new Debug.MemoryInfo();
    Debug.getMemoryInfo(memory);
    out.putDouble("ramMB", memory.getTotalPss() / 1024.0);
    int threads = readThreads();
    if (threads > 0) out.putInt("threads", threads);

    UiThreadUtil.runOnUiThread(new Runnable() {
      @Override
      public void run() {
        try {
          long now = System.nanoTime();
          double seconds = Math.max((now - windowStartNanos) / 1_000_000_000.0, 0.001);
          if (running) {
            out.putDouble("uiFps", frames / seconds);
            out.putDouble("janky", frames > 0 ? janky * 100.0 / frames : 0);
          }
          frames = 0;
          janky = 0;
          windowStartNanos = now;
          out.putDouble("maxFps", refreshRate());
          Activity activity = getCurrentActivity();
          if (activity != null && activity.getWindow() != null) {
            out.putInt("views", countViews(activity.getWindow().getDecorView()));
          }
          promise.resolve(out);
        } catch (Exception e) {
          promise.reject("rentgen", e);
        }
      }
    });
  }

  private static int countViews(View view) {
    int count = 1;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) count += countViews(group.getChildAt(i));
    }
    return count;
  }

  private static int readThreads() {
    try (BufferedReader reader = new BufferedReader(new FileReader("/proc/self/status"))) {
      String line;
      while ((line = reader.readLine()) != null) {
        if (line.startsWith("Threads:")) return Integer.parseInt(line.substring(8).trim());
      }
    } catch (Exception e) {
    }
    return -1;
  }
}
