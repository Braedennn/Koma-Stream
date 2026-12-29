package com.koma.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** A television fetches its video through this phone, so Koma has to go on while the screen is off. */
public class CastService extends Service {
  static volatile boolean running;
  private PowerManager.WakeLock wake;
  private WifiManager.WifiLock wifi;

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    boolean channels = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O;
    if (channels) {
      ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(
          new NotificationChannel("cast", "Casting to a TV", NotificationManager.IMPORTANCE_LOW));
    }
    Notification.Builder note = channels ? new Notification.Builder(this, "cast") : new Notification.Builder(this);
    startForeground(7, note.setSmallIcon(android.R.drawable.ic_media_play)
        .setContentTitle("Playing on your TV")
        .setContentText("Tap to open the controls")
        .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
        .setOngoing(true).build());
    if (wake == null) {
      wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "koma:cast");
      wake.acquire(12 * 60 * 60 * 1000L);
      wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE))
          .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "koma:cast");
      wifi.acquire();
    }
    running = true;
    return START_NOT_STICKY;
  }

  @Override
  public void onTaskRemoved(Intent root) {
    stopSelf(); // the controls went with the app
  }

  @Override
  public void onDestroy() {
    running = false;
    if (wake != null && wake.isHeld()) wake.release();
    if (wifi != null && wifi.isHeld()) wifi.release();
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
